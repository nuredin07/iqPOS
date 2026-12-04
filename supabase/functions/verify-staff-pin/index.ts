// @ts-ignore Deno resolves URL imports at runtime; TypeScript does not.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// The TypeScript project does not include Deno's global type declarations.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const allowedOrigin =
  Deno.env.get("ALLOWED_ORIGIN") ?? "http://localhost:5173";

const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function hashText(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const origin = req.headers.get("origin");

  if (origin && origin !== allowedOrigin) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Required server configuration is missing.");
    return jsonResponse({ error: "Server configuration error" }, 500);
  }
  
  let body: { cafeSlug?: unknown; pin?: unknown };

  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  const cafeSlug = body.cafeSlug;
  const pin = body.pin;

  if (
    typeof cafeSlug !== "string" ||
    !/^[a-z0-9-]{1,80}$/.test(cafeSlug) ||
    typeof pin !== "string" ||
    !/^[0-9]{4}$/.test(pin)
  ) {
    return jsonResponse({ error: "Invalid PIN or café" }, 400);
  }

  // Supabase's edge gateway normally provides these request headers.
  // Do not accept a rate-limit key supplied by the browser, and do not
  // put all clients into one shared "unknown" rate-limit bucket.
  const clientIp =
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-real-ip");

  if (!clientIp) {
    console.error("No client IP header was available for PIN rate limiting.");
    return jsonResponse({ error: "Login temporarily unavailable" }, 503);
  }

  const attemptKey = await hashText(`${clientIp}|${cafeSlug}`);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  try {
    // The database function applies the attempt limit and verifies
    // the PIN hash. No PIN hash is sent to the browser.
    const { data: staffRows, error: verifyError } = await admin.rpc(
      "verify_cafe_staff_pin",
      {
        p_cafe_slug: cafeSlug,
        p_pin: pin,
        p_attempt_key: attemptKey,
      },
    );

    if (verifyError) {
      console.error("PIN verification database error.");
      return jsonResponse({ error: "Login temporarily unavailable" }, 503);
    }

    const staff = staffRows?.[0];

    if (!staff?.auth_user_id || !staff?.cafe_id) {
      return jsonResponse({ error: "Invalid PIN or too many attempts" }, 401);
    }

    // Resolve the Auth user only after successful PIN verification.
    const { data: userResult, error: userError } =
      await admin.auth.admin.getUserById(staff.auth_user_id);

    const email = userResult.user?.email;

    if (userError || !email || !userResult.user) {
      console.error("Staff Auth identity is not correctly provisioned.");
      return jsonResponse({ error: "Staff account is not configured" }, 503);
    }
    
    // Generate a one-time Supabase Auth magic-link token.
    // We do not email it: the PIN has already been verified.
    const { data: linkData, error: linkError } =
      await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

    const emailOtp = linkData?.properties?.email_otp;

    if (linkError || !emailOtp) {
      console.error("Could not generate a staff login token.");
      return jsonResponse({ error: "Login temporarily unavailable" }, 503);
    }

    // The frontend must exchange this token with
    // supabase.auth.verifyOtp({ email, token: emailOtp, type: "magiclink" }).
    // Never store the OTP in localStorage or sessionStorage.
    return jsonResponse({
      email,
      emailOtp,
      cafeId: staff.cafe_id,
      staffName: staff.staff_name,
      role: staff.staff_role,
    });
  } catch {
    console.error("Unexpected PIN login failure.");
    return jsonResponse({ error: "Login temporarily unavailable" }, 500);
  }
});
