/** Cloudflare Worker entry point for the vinext-starter template. */
import {
  handleImageOptimization,
  DEFAULT_DEVICE_SIZES,
  DEFAULT_IMAGE_SIZES,
} from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: {
          format: string;
          quality: number;
        }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

// Security headers on every response. Kept to ones that can't break the app:
// no full Content-Security-Policy yet, only "no other site may frame these
// pages" (stops clickjacking on the agreement, estimate and invoice pages).
// The app itself may frame them: the estimate/invoice preview in the editor.
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": "frame-ancestors 'self'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "geolocation=(), microphone=(), payment=(), usb=(), interest-cohort=()",
};

// The public quote request form (/quote/<company>) is meant to be embedded
// on the company's own website, so any site may frame it.
const EMBEDDABLE = /^\/quote\/[^/]+\/?$/;

function withSecurityHeaders(response: Response, pathname = ""): Response {
  const secured = new Response(response.body, response);
  const embeddable = EMBEDDABLE.test(pathname);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (embeddable && name === "X-Frame-Options") {
      secured.headers.delete(name);
      continue;
    }
    if (embeddable && name === "Content-Security-Policy") {
      secured.headers.set(name, "frame-ancestors *");
      continue;
    }
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  }
  return secured;
}

async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/_vinext/image") {
    const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
    return handleImageOptimization(
      request,
      {
        fetchAsset: (path) =>
          env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body)
            .transform(width > 0 ? { width } : {})
            .output({ format, quality });
          return result.response();
        },
      },
      allowedWidths,
    );
  }

  return handler.fetch(request, env, ctx);
}

const worker = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return withSecurityHeaders(await route(request, env, ctx), new URL(request.url).pathname);
  },
};

export default worker;
