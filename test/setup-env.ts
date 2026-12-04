import { randomBytes } from 'node:crypto';

process.env.CHUNKS_INDEX = `e2e-chunks-${randomBytes(4).toString('hex')}`;
