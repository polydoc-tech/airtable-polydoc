/**
 * Pure PolyDoc request-body builder, shared by the Airtable Blocks SDK extension
 * and the Run-a-script recipes. Framework-agnostic and side-effect free so it can
 * be unit-tested without an Airtable or browser runtime. Ported from the n8n
 * reference connector (n8n-nodes-polydoc/nodes/PolyDoc/GenericFunctions.ts).
 *
 * Field shapes follow the PolyDoc API request schema (https://docs.polydoc.tech).
 */

export type JsonObject = Record<string, unknown>;

export type PolyDocOperation = 'pdf' | 'screenshot' | 'einvoice';
export type PolyDocSourceType = 'url' | 'html' | 'template';
export type PolyDocDeliveryMode = 'download' | 'cloudStorage' | 'webhook';

export interface PolyDocParams {
  operation: PolyDocOperation;
  sourceType: PolyDocSourceType;
  url?: string;
  html?: string;
  templateId?: string;
  templateData?: JsonObject;
  filename?: string;
  tag?: string;
  timeout?: number;
  /** PDF UI options: format, landscape, printBackground, scale, pageRanges, outline, tagged, margin* */
  pdfOptions?: JsonObject;
  /** Screenshot UI options: imageType, fullPage, quality, viewportWidth, viewportHeight, devicePixelRatio */
  screenshotOptions?: JsonObject;
  eInvoiceStandard?: 'facturx' | 'zugferd';
  eInvoiceProfile?: string;
  eInvoiceVerify?: boolean;
  invoice?: JsonObject;
  /** Raw object deep-merged into the request body for any field not surfaced as a UI control. */
  advanced?: JsonObject;
  delivery: {
    mode: PolyDocDeliveryMode;
    presignedUrl?: string;
    webhook?: JsonObject;
    binaryPropertyName?: string;
  };
}

export interface PolyDocRequest {
  endpoint: '/pdf/convert' | '/screenshot/convert';
  body: JsonObject;
  isBinary: boolean;
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep-merge `source` into `target` (source wins). Arrays and scalars overwrite. */
export function mergeDeep(target: JsonObject, source: JsonObject): JsonObject {
  const out: JsonObject = { ...target };
  for (const [key, value] of Object.entries(source)) {
    // The advanced JSON is user-supplied; skip prototype-pollution keys.
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = mergeDeep(out[key] as JsonObject, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function resolveSource(params: PolyDocParams): string {
  switch (params.sourceType) {
    case 'url':
      return params.url ?? '';
    case 'html':
      return params.html ?? '';
    case 'template':
      return `[template:${params.templateId ?? ''}]`;
    default:
      return '';
  }
}

function buildLayout(opts: JsonObject): JsonObject | undefined {
  const layout: JsonObject = {};
  if (typeof opts.format === 'string' && opts.format !== '') layout.format = opts.format;
  for (const flag of ['landscape', 'printBackground', 'outline', 'tagged'] as const) {
    if (typeof opts[flag] === 'boolean') layout[flag] = opts[flag];
  }
  if (typeof opts.scale === 'number') layout.scale = opts.scale;
  if (typeof opts.pageRanges === 'string' && opts.pageRanges !== '')
    layout.pageRanges = opts.pageRanges;

  const margins = ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'] as const;
  if (margins.some((m) => opts[m] !== undefined && opts[m] !== '')) {
    layout.margin = {
      top: opts.marginTop ?? '0',
      right: opts.marginRight ?? '0',
      bottom: opts.marginBottom ?? '0',
      left: opts.marginLeft ?? '0',
    };
  }
  return Object.keys(layout).length > 0 ? layout : undefined;
}

function buildScreenshot(opts: JsonObject): JsonObject | undefined {
  const shot: JsonObject = {};
  if (typeof opts.imageType === 'string' && opts.imageType !== '') shot.type = opts.imageType;
  if (typeof opts.fullPage === 'boolean') shot.fullPage = opts.fullPage;
  if (typeof opts.quality === 'number') shot.quality = opts.quality;
  if (typeof opts.viewportWidth === 'number' && typeof opts.viewportHeight === 'number') {
    const viewport: JsonObject = { width: opts.viewportWidth, height: opts.viewportHeight };
    if (typeof opts.devicePixelRatio === 'number' && opts.devicePixelRatio > 0)
      viewport.devicePixelRatio = opts.devicePixelRatio;
    shot.viewport = viewport;
  }
  return Object.keys(shot).length > 0 ? shot : undefined;
}

/** Assemble the PolyDoc request body and target endpoint from resolved params. */
export function buildRequestBody(params: PolyDocParams): PolyDocRequest {
  const endpoint = params.operation === 'screenshot' ? '/screenshot/convert' : '/pdf/convert';
  const body: JsonObject = { source: resolveSource(params) };

  if (params.templateData && Object.keys(params.templateData).length > 0)
    body.templateData = params.templateData;
  if (params.filename) body.filename = params.filename;
  if (params.tag) body.tag = params.tag;
  if (typeof params.timeout === 'number' && params.timeout > 0) body.timeout = params.timeout;

  if (params.operation === 'pdf') {
    const layout = params.pdfOptions ? buildLayout(params.pdfOptions) : undefined;
    if (layout) body.layout = layout;
  }

  if (params.operation === 'screenshot') {
    const shot = params.screenshotOptions ? buildScreenshot(params.screenshotOptions) : undefined;
    if (shot) body.screenshot = shot;
  }

  if (params.operation === 'einvoice') {
    const eInvoice: JsonObject = {
      standard: params.eInvoiceStandard,
      profile: params.eInvoiceProfile,
      invoice: params.invoice ?? {},
    };
    if (typeof params.eInvoiceVerify === 'boolean') eInvoice.verify = params.eInvoiceVerify;
    body.eInvoice = eInvoice;
  }

  const isBinary = params.delivery.mode === 'download';
  if (params.delivery.mode === 'cloudStorage' && params.delivery.presignedUrl) {
    body.cloudStorage = { presignedUrl: params.delivery.presignedUrl };
  }
  if (params.delivery.mode === 'webhook' && params.delivery.webhook) {
    body.webhook = params.delivery.webhook;
  }

  const merged =
    params.advanced && Object.keys(params.advanced).length > 0
      ? mergeDeep(body, params.advanced)
      : body;

  return { endpoint, body: merged, isBinary };
}

/** Default output filename when the user did not set one. */
export function defaultFilename(operation: PolyDocOperation, imageType?: string): string {
  if (operation === 'screenshot') {
    const ext = imageType === 'jpeg' ? 'jpg' : (imageType ?? 'png');
    return `screenshot.${ext}`;
  }
  return 'document.pdf';
}

/** The gateway's 400 `details: [{ path, message }]` as `path: message; ...`, or undefined. */
function formatValidationDetails(details: unknown): string | undefined {
  if (!Array.isArray(details)) return undefined;
  const parts: string[] = [];
  for (const d of details) {
    if (!isPlainObject(d) || typeof d.message !== 'string') continue;
    parts.push(typeof d.path === 'string' && d.path ? `${d.path}: ${d.message}` : d.message);
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

/** Best-effort extraction of PolyDoc's `{ error, message }` from an error response body. */
export function extractApiErrorMessage(payload: unknown): string | undefined {
  let value: unknown = payload;
  if (value instanceof ArrayBuffer) value = new TextDecoder().decode(value);
  if (typeof value === 'string') {
    const text = value;
    try {
      value = JSON.parse(text);
    } catch {
      return text || undefined;
    }
  }
  if (isPlainObject(value)) {
    const message =
      typeof value.message === 'string' ? value.message : typeof value.error === 'string' ? value.error : undefined;
    const details = formatValidationDetails(value.details);
    if (!details) return message;
    return message ? `${message} (${details})` : details;
  }
  return undefined;
}
