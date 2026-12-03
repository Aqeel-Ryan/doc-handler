import type { Db } from '@spot/db';

export const DEPS = Symbol('DEPS');
export interface Deps { db: Db; now: () => Date }
