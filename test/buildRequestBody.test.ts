import { describe, expect, it } from 'vitest';
import {
  buildRequestBody,
  defaultFilename,
  extractApiErrorMessage,
  mergeDeep,
  type PolyDocParams,
} from '../src/buildRequestBody';

function base(overrides: Partial<PolyDocParams>): PolyDocParams {
  return {
    operation: 'pdf',
    sourceType: 'url',
    url: 'https://example.com',
    delivery: { mode: 'download', binaryPropertyName: 'data' },
    ...overrides,
  };
}

describe('buildRequestBody', () => {
  it('PDF from URL targets /pdf/convert and is binary', () => {
    const r = buildRequestBody(base({}));
    expect(r.endpoint).toBe('/pdf/convert');
    expect(r.isBinary).toBe(true);
    expect(r.body).toEqual({ source: 'https://example.com' });
  });

  it('HTML source passes the raw HTML through', () => {
    const r = buildRequestBody(base({ sourceType: 'html', html: '<h1>Hi</h1>', url: undefined }));
    expect(r.body.source).toBe('<h1>Hi</h1>');
  });

  it('Template source is wrapped as [template:ID] and carries templateData', () => {
    const r = buildRequestBody(
      base({
        sourceType: 'template',
        templateId: 'jlE-whg',
        url: undefined,
        templateData: { invoice_number: 'INV-1' },
      }),
    );
    expect(r.body.source).toBe('[template:jlE-whg]');
    expect(r.body.templateData).toEqual({ invoice_number: 'INV-1' });
  });

  it('omits empty templateData', () => {
    const r = buildRequestBody(base({ sourceType: 'template', templateId: 'x', templateData: {} }));
    expect(r.body).not.toHaveProperty('templateData');
  });

  it('maps PDF options into a layout object, dropping unset fields', () => {
    const r = buildRequestBody(
      base({ pdfOptions: { format: 'A4', landscape: true, marginTop: '10mm' } }),
    );
    expect(r.body.layout).toEqual({
      format: 'A4',
      landscape: true,
      margin: { top: '10mm', right: '0', bottom: '0', left: '0' },
    });
  });

  it('does not attach a layout when no PDF options are set', () => {
    const r = buildRequestBody(base({ pdfOptions: {} }));
    expect(r.body).not.toHaveProperty('layout');
  });

  it('Screenshot targets /screenshot/convert and nests viewport', () => {
    const r = buildRequestBody(
      base({
        operation: 'screenshot',
        screenshotOptions: {
          imageType: 'jpeg',
          fullPage: true,
          viewportWidth: 1024,
          viewportHeight: 768,
          devicePixelRatio: 2,
        },
      }),
    );
    expect(r.endpoint).toBe('/screenshot/convert');
    expect(r.body.screenshot).toEqual({
      type: 'jpeg',
      fullPage: true,
      viewport: { width: 1024, height: 768, devicePixelRatio: 2 },
    });
  });

  it('E-Invoice nests the eInvoice payload and uses /pdf/convert', () => {
    const r = buildRequestBody(
      base({
        operation: 'einvoice',
        sourceType: 'html',
        html: '<h1>Invoice</h1>',
        url: undefined,
        eInvoiceStandard: 'zugferd',
        eInvoiceProfile: 'en16931',
        eInvoiceVerify: true,
        invoice: { number: 'INV-1' },
      }),
    );
    expect(r.endpoint).toBe('/pdf/convert');
    expect(r.body.eInvoice).toEqual({
      standard: 'zugferd',
      profile: 'en16931',
      invoice: { number: 'INV-1' },
      verify: true,
    });
  });

  it('Cloud Storage delivery is non-binary and sets cloudStorage', () => {
    const r = buildRequestBody(
      base({ delivery: { mode: 'cloudStorage', presignedUrl: 'https://put.example/abc' } }),
    );
    expect(r.isBinary).toBe(false);
    expect(r.body.cloudStorage).toEqual({ presignedUrl: 'https://put.example/abc' });
  });

  it('Webhook delivery is non-binary and sets the webhook object', () => {
    const r = buildRequestBody(
      base({ delivery: { mode: 'webhook', webhook: { url: 'https://hook', async: true } } }),
    );
    expect(r.isBinary).toBe(false);
    expect(r.body.webhook).toEqual({ url: 'https://hook', async: true });
  });

  it('deep-merges advanced JSON into the body (advanced wins)', () => {
    const r = buildRequestBody(
      base({
        pdfOptions: { format: 'A4' },
        advanced: { pdf: { pdfa: { level: '3b' } }, layout: { landscape: true } },
      }),
    );
    expect((r.body.pdf as Record<string, unknown>).pdfa).toEqual({ level: '3b' });
    // advanced.layout merges with the generated layout rather than replacing it
    expect(r.body.layout).toEqual({ format: 'A4', landscape: true });
  });

  it('includes filename, tag and positive timeout when provided', () => {
    const r = buildRequestBody(base({ filename: 'out.pdf', tag: 'run1', timeout: 60000 }));
    expect(r.body.filename).toBe('out.pdf');
    expect(r.body.tag).toBe('run1');
    expect(r.body.timeout).toBe(60000);
  });

  it('drops a non-positive timeout', () => {
    const r = buildRequestBody(base({ timeout: 0 }));
    expect(r.body).not.toHaveProperty('timeout');
  });
});

describe('mergeDeep', () => {
  it('merges nested objects without losing sibling keys', () => {
    expect(mergeDeep({ a: { x: 1 }, b: 2 }, { a: { y: 2 } })).toEqual({ a: { x: 1, y: 2 }, b: 2 });
  });

  it('overwrites scalars and arrays', () => {
    expect(mergeDeep({ a: 1, list: [1, 2] }, { a: 9, list: [3] })).toEqual({ a: 9, list: [3] });
  });

  it('ignores prototype-pollution keys in the source', () => {
    const malicious = JSON.parse(
      '{"__proto__":{"polluted":"yes"},"constructor":{"polluted":"yes"},"safe":"kept"}',
    );
    const merged = mergeDeep({ existing: 1 }, malicious) as Record<string, unknown>;
    expect(merged.safe).toBe('kept');
    expect(merged.existing).toBe(1);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged.polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('defaultFilename', () => {
  it('uses document.pdf for PDF and e-invoice', () => {
    expect(defaultFilename('pdf')).toBe('document.pdf');
    expect(defaultFilename('einvoice')).toBe('document.pdf');
  });

  it('maps screenshot image type to an extension, jpeg becomes jpg', () => {
    expect(defaultFilename('screenshot', 'png')).toBe('screenshot.png');
    expect(defaultFilename('screenshot', 'jpeg')).toBe('screenshot.jpg');
    expect(defaultFilename('screenshot')).toBe('screenshot.png');
  });
});

describe('extractApiErrorMessage', () => {
  it('reads message then error from a JSON object', () => {
    expect(extractApiErrorMessage({ message: 'bad', error: 'x' })).toBe('bad');
    expect(extractApiErrorMessage({ error: 'only-error' })).toBe('only-error');
  });

  it('parses a JSON string body', () => {
    expect(extractApiErrorMessage('{"message":"parsed"}')).toBe('parsed');
  });

  it('returns a non-JSON string as-is', () => {
    expect(extractApiErrorMessage('plain text error')).toBe('plain text error');
  });

  it('decodes an ArrayBuffer error body', () => {
    const buf = new TextEncoder().encode('{"error":"from-bytes"}').buffer;
    expect(extractApiErrorMessage(buf)).toBe('from-bytes');
  });
});

describe('extractApiErrorMessage with validation details', () => {
  const envelope = {
    success: false,
    message: 'Request validation failed. Please check the request body against the API documentation.',
    error: 'Bad Request',
    details: [{ path: 'eInvoice.invoice.issueDate', message: "must have required property 'issueDate'" }],
  };

  it('appends the validation details to the message', () => {
    expect(extractApiErrorMessage(envelope)).toBe(
      "Request validation failed. Please check the request body against the API documentation. (eInvoice.invoice.issueDate: must have required property 'issueDate')",
    );
  });

  it('joins several details with a semicolon', () => {
    const body = { ...envelope, details: [{ path: 'a', message: 'bad' }, { path: 'b', message: 'worse' }] };
    expect(extractApiErrorMessage(body)).toBe('Request validation failed. Please check the request body against the API documentation. (a: bad; b: worse)');
  });

  it('reads the details from a body that arrives as bytes', () => {
    expect(extractApiErrorMessage(new TextEncoder().encode(JSON.stringify(envelope)).buffer)).toContain('(eInvoice.invoice.issueDate: ');
  });

  it('keeps the plain message when there are no details', () => {
    expect(extractApiErrorMessage({ message: 'Too many requests.', details: [] })).toBe('Too many requests.');
    expect(extractApiErrorMessage({ error: 'Bad Request' })).toBe('Bad Request');
  });
});
