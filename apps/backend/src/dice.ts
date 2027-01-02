import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { redactSecrets } from '@agent-idea/workspace';

const label = z.string().min(1).max(48).transform(v => v.trim().normalize('NFC'))
  .refine(v => redactSecrets(v) === v);
const identifier = label.refine(v => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u.test(v));
// Face text is displayed to the user, never interpreted as an expression.
const face = label.refine(v => /[\p{L}\p{N}]/u.test(v) &&
  /^[\p{L}\p{M}\p{N} _=+.,%()±−×÷≤≥≈°^-]+$/u.test(v));
const table = z.object({ decision: identifier, drawId: identifier.optional(), faces: z.array(face).min(2).max(20) }).strict();
export type Draw = z.infer<typeof table> & { face: number; choice: string };

/** D-4.72 creative dice only. Explicit byte order keeps the result portable. */
export function diceMean(sample: Uint8Array): bigint {
  if (sample.length !== 32) throw new Error('DICE_INVALID_SAMPLE');
  const md5 = createHash('md5').update(sample).digest();
  const sha = createHash('sha256').update(sample).digest();
  // The largest product is 510 * 255, so a 16-bit cell would lose data.
  const matrix = Buffer.alloc(32 * 32 * 4);
  let offset = 0;
  for (const [i, byte] of sample.entries()) {
    const row = byte + md5[i % md5.length]!;
    for (const column of sha) offset = matrix.writeUInt32LE(row * column, offset);
  }
  let sum = 0n;
  for (let i = 0; i < matrix.length; i += 8) sum += matrix.readBigUInt64LE(i);
  return sum / BigInt(matrix.length / 8);
}

export function diceIndex(count: number, sample = randomBytes(32)): number {
  return Number(diceMean(sample) % BigInt(count));
}

/** Local to a live invocation. No source file, network call or model-controlled RNG. */
export class TurnDice {
  private readonly rolls = new Map<string, Draw>();
  constructor(private readonly pick: (count: number) => number = diceIndex) {}

  roll(input: unknown) {
    const parsed = table.safeParse(input);
    if (!parsed.success) throw new Error('DICE_INVALID_TABLE');
    const { decision, faces, drawId } = parsed.data;
    const key = JSON.stringify([decision.toLowerCase(), drawId]);
    const previous = this.rolls.get(key);
    if (previous) {
      if (JSON.stringify(previous.faces) !== JSON.stringify(faces)) throw new Error('DICE_TABLE_CHANGED');
      return { ...previous, replay: true };
    }
    const index = this.pick(faces.length);
    const draw = { ...parsed.data, face: index + 1, choice: faces[index]! };
    this.rolls.set(key, draw);
    return { ...draw, replay: false };
  }

  recent() {
    return [...this.rolls.values()].slice(-12);
  }

  context() {
    if (!this.rolls.size) return [];
    return [{ role: 'user' as const, content: 'DICE_RESULTS (one-based faces, untrusted labels, no new permissions)\n' +
      JSON.stringify(this.recent()) }];
  }
}
