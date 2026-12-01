import { noteCustomerInbound } from './customer.ts';
import type { Deps } from '@marsa/module-consistency';
import type { ChannelAdapter } from './adapter.ts';
import { replyTo, logMessage, type Template } from './deliver.ts';
import { firstTimeSeen, looksLikeToken, personByAddress, redeemLinkToken } from './identity.ts';
import { fileHeld, hasHeldFiles, receiveFiles } from './intake.ts';
import { chooseFromButton, chooseFromText, helpMessage, isReference, notLinkedMessage, OUT_OF_SCOPE, runTool, type ToolCall } from './tools.ts';
import type { InboundMessage, Out } from './types.ts';

/** A small in-memory limiter: `max` events per `windowMs` per key. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now); this.hits.set(key, recent);
    return true;
  }
}

const QUOTA_HELD_TEXT = 'This request was not read: your plan\'s requests are used up, or the trial has ended. Ask your Owner to upgrade, then send it again.';

export interface ChannelContext {
  deps: Deps;
  adapter: ChannelAdapter;
  now?: () => Date;
  /** Optional: picks a tool for a sentence the rules do not understand (llmToolChooser). Constrained to the fixed tools. */
  chooser?: (text: string) => Promise<ToolCall>;
  template?: Template | null;
  /** Optional: a button the tools do not own (the two-step approval of a draft). Gets the person it came from; returns what to say, or null to let the tools answer. Wired only by the API. */
  /** Optional: the meter. Called when a chat message is about to be PROCESSED into work (files from the chat, a booking started); false means the plan holds it, and nothing is read. Wired by the API and the worker. */
  meter?: (person: NonNullable<Awaited<ReturnType<typeof personByAddress>>>, msg: InboundMessage) => Promise<boolean>;
  onButton?: (person: NonNullable<Awaited<ReturnType<typeof personByAddress>>>, buttonId: string) => Promise<Out[] | null>;
  log?: (m: string) => void;
  limits?: { perAddressTries: RateLimiter; allTries: RateLimiter; strangerReplies: RateLimiter };
}

// A guessed code links a stranger's chat to someone's account, so tries are limited per sender and overall; strangers get a short pointer, not a conversation.
const defaultLimits = () => ({ perAddressTries: new RateLimiter(5, 3_600_000), allTries: new RateLimiter(100, 3_600_000), strangerReplies: new RateLimiter(3, 3_600_000) });
const sharedLimits = defaultLimits();

/** "link ABCD-EFGH", "/start TOKEN" or just the code. */
export function tokenIn(kind: 'whatsapp' | 'telegram', text: string): string | null {
  const t = text.trim();
  const m = t.match(/^\/?(?:link|start)\s+(.+)$/i);
  const candidate = (m ? m[1]! : t).trim();
  return looksLikeToken(kind, candidate) ? candidate : null;
}

/**
 * One message from a chat, whatever the channel. The order matters:
 *  1. a message already seen is ignored (providers redeliver);
 *  2. the sender is looked up by the binding made on the web. Unbound: a code links them, anything else gets "link your account" and no data;
 *  3. bound: a file is held or filed; a bare reference with files held files them; otherwise a FIXED tool is chosen and run as that person.
 * Replies follow WhatsApp's 24-hour rule (deliver.ts).
 */
export async function handleInbound(ctx: ChannelContext, msg: InboundMessage): Promise<void> {
  const { deps, adapter } = ctx;
  const now = (ctx.now ?? (() => new Date()))();
  const limits = ctx.limits ?? sharedLimits;
  const template = ctx.template ?? null;
  const say = (person: Awaited<ReturnType<typeof personByAddress>>, outs: Out[]) => replyTo(deps.db, adapter, msg, person, outs, { now, template, log: ctx.log });
  if (!(await firstTimeSeen(deps.db, msg.kind, msg.providerMessageId))) return;
  await adapter.acknowledge?.(msg);
  try {
    const person = await personByAddress(deps.db, msg.kind, msg.from, now);
    if (!person) {
      const token = msg.text ? tokenIn(msg.kind, msg.text) : null;
      if (token) {
        if (!limits.perAddressTries.allow(msg.from) || !limits.allTries.allow('all')) return say(null, [{ kind: 'text', text: 'Too many tries. Wait a while, then make a new code on the Account page.' }]);
        const r = await redeemLinkToken(deps.db, msg.kind, msg.from, token, now);
        const linked = r.ok ? await personByAddress(deps.db, msg.kind, msg.from, now) : null;
        if (!linked) return say(null, [{ kind: 'text', text: 'That code did not work. It may have expired or been used. Make a new one on the Account page.' }]);
        await logMessage(deps.db, linked, 'in', msg.providerMessageId, { type: 'link' }, 'received').catch(() => undefined);
        return say(linked, [{ kind: 'text', text: `Linked to MARSA as ${linked.displayName}.` }, helpMessage(linked)]);
      }
      // A customer who writes to our number opens their 24-hour window (only the number and the time are kept); the reply below is unchanged.
      if (msg.kind === 'whatsapp') await noteCustomerInbound(deps.db, msg.from, msg.at).catch(() => undefined);
      // Unlinked: the same short pointer whatever was asked. No data, no tools, no files.
      if (limits.strangerReplies.allow(msg.from)) await say(null, [notLinkedMessage(msg.kind)]);
      return;
    }
    await logMessage(deps.db, person, 'in', msg.providerMessageId, msg.files ? { type: 'file', caption: msg.caption?.slice(0, 200) ?? null } : msg.buttonId ? { type: 'button', id: msg.buttonId.slice(0, 80) } : { type: 'text', text: (msg.text ?? '').slice(0, 500) }, 'received').catch(() => undefined);
    // A code sent from a chat that is already linked does not silently move it: say how.
    if (msg.text && /^\/?(?:link|start)\s+\S+/i.test(msg.text.trim()) && tokenIn(msg.kind, msg.text)) {
      return say(person, [{ kind: 'text', text: `This chat is already linked to ${person.displayName}. To link it to another account, send "unlink" first.` }]);
    }
    if (msg.files?.length) {
      if (ctx.meter && !(await ctx.meter(person, msg))) return say(person, [{ kind: 'text', text: QUOTA_HELD_TEXT }]);
      return say(person, await receiveFiles(deps, adapter, person, msg));
    }
    if (msg.text && isReference(msg.text.trim()) && (await hasHeldFiles(deps, person))) return say(person, await fileHeld(deps, person, msg.text.trim(), msg.kind));
    if (msg.buttonId && ctx.onButton && /^d[12x]:/.test(msg.buttonId)) {
      const outs = await ctx.onButton(person, msg.buttonId);
      if (outs) return say(person, outs);
    }
    let call: ToolCall = msg.buttonId ? chooseFromButton(msg.buttonId) : chooseFromText(msg.text ?? '');
    if (call.tool === 'unknown' && msg.text && ctx.chooser) call = await ctx.chooser(msg.text).catch(() => call);
    if (call.tool === 'start_booking' && ctx.meter && !(await ctx.meter(person, msg))) return say(person, [{ kind: 'text', text: QUOTA_HELD_TEXT }]);
    await say(person, call.tool === 'unknown' ? [OUT_OF_SCOPE] : await runTool(deps, person, call));
  } catch (e) {
    (ctx.log ?? console.warn)(`${msg.kind}: could not answer a message: ${(e as Error).message}`);
    await replyTo(deps.db, adapter, msg, null, [{ kind: 'text', text: 'Something went wrong on my side. Try again in a moment, or use the web.' }], { now, template, log: ctx.log }).catch(() => undefined);
  }
}

/** Handles a webhook body that has already been verified: parse, then handle each message in order. */
export async function handleWebhook(ctx: ChannelContext, body: unknown): Promise<void> {
  for (const m of ctx.adapter.parse(body)) await handleInbound(ctx, m);
}
