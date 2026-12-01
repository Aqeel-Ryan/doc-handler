'use client';
import { AssistantDock } from '@/components/assistant/Assistant';

/** The assistant, always one click away: a round launcher at the bottom right of every screen that opens a docked chat (it hides on its own full page). */
export function AssistantButton() { return <AssistantDock />; }
