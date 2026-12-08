// Preloaded with --import in a child process (and so in its worker threads, which inherit the flags): every way out to the network throws and is written to NO_NET_LOG.
// Used by local-ocr-network.unit.test.ts to prove the local OCR sends nothing outside (decision 70, round 4.1).
import fs from 'node:fs';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { isMainThread } from 'node:worker_threads';

const log = (where) => { fs.appendFileSync(process.env.NO_NET_LOG, `${isMainThread ? 'main' : 'worker'} ${where}\n`); return new Error(`network blocked (${where})`); };
globalThis.fetch = async (u) => { throw log(`fetch ${String(u).slice(0, 60)}`); };
for (const [mod, name] of [[http, 'http'], [https, 'https']]) { mod.request = () => { throw log(`${name}.request`); }; mod.get = () => { throw log(`${name}.get`); }; }
net.connect = net.createConnection = () => { throw log('net.connect'); };
net.Socket.prototype.connect = function () { throw log('socket.connect'); };
tls.connect = () => { throw log('tls.connect'); };
dns.lookup = () => { throw log('dns.lookup'); };
dns.promises.lookup = async () => { throw log('dns.promises.lookup'); };
// where the guard is in place (the test checks the OCR's worker thread has it too)
if (process.env.NO_NET_LOADED) fs.appendFileSync(process.env.NO_NET_LOADED, `${isMainThread ? 'main' : 'worker'}\n`);
