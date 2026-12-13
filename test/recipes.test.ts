import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arrayBufferToBase64, polydocConvert } from '../recipes/_shared.js';

const recipesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'recipes');
const recipeFiles = readdirSync(recipesDir).filter((f) => f.endsWith('.js') && f !== '_shared.js');
const sharedSrc = readFileSync(join(recipesDir, '_shared.js'), 'utf8');

/** The text of a top-level `async function name(...)` up to its closing brace at column 0. */
function functionSource(src: string, name: string): string {
  const match = src.match(new RegExp(`async function ${name}\\([\\s\\S]*?^}`, 'm'));
  if (!match) throw new Error(`${name} not found`);
  return match[0];
}

describe('arrayBufferToBase64', () => {
  it('matches Node base64 for a short buffer', () => {
    const bytes = new TextEncoder().encode('%PDF-1.7 hello');
    expect(arrayBufferToBase64(bytes.buffer)).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('matches Node base64 across the 0x8000 chunk boundary', () => {
    // 100000 bytes forces multiple btoa chunks; a wrong boundary would corrupt the output.
    const bytes = new Uint8Array(100_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
    expect(arrayBufferToBase64(bytes.buffer)).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('handles an empty buffer', () => {
    expect(arrayBufferToBase64(new Uint8Array(0).buffer)).toBe('');
  });
});

describe('recipe files are self-contained copy-paste scripts', () => {
  it('ships the three angles', () => {
    expect(recipeFiles.sort()).toEqual([
      'generate-einvoice.js',
      'html-url-to-pdf.js',
      'url-to-screenshot.js',
    ]);
  });

  for (const file of recipeFiles) {
    describe(file, () => {
      const src = readFileSync(join(recipesDir, file), 'utf8');

      it('has no import/export (Airtable script editor has no modules)', () => {
        expect(src).not.toMatch(/^\s*import\s/m);
        expect(src).not.toMatch(/^\s*export\s/m);
      });

      it('inlines polydocConvert exactly as recipes/_shared.js has it', () => {
        expect(functionSource(src, 'polydocConvert')).toBe(functionSource(sharedSrc, 'polydocConvert'));
      });

      it('inlines every helper it calls', () => {
        for (const fn of ['arrayBufferToBase64', 'polydocConvert', 'uploadAttachment']) {
          expect(src).toContain(`function ${fn}(`);
        }
      });

      it('reads inputs and posts to PolyDoc', () => {
        expect(src).toContain('input.config()');
        expect(src).toContain('api.polydoc.tech');
        expect(src).toContain('uploadAttachment');
      });
    });
  }
});

describe('polydocConvert', () => {
  const envelope = {
    success: false,
    message: 'Request validation failed. Please check the request body against the API documentation.',
    error: 'Bad Request',
    details: [{ path: 'eInvoice.invoice.issueDate', message: "must have required property 'issueDate'" }],
  };
  const server = createServer((_req, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(envelope));
  });
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('puts the validation details of a 400 into the thrown message', async () => {
    await expect(
      polydocConvert({ baseUrl, apiKey: 'k', sandbox: true, endpoint: '/v1/convert/pdf', body: {} }),
    ).rejects.toThrow(
      "PolyDoc /v1/convert/pdf failed (400): Request validation failed. Please check the request body against the API documentation. (eInvoice.invoice.issueDate: must have required property 'issueDate')",
    );
  });
});
