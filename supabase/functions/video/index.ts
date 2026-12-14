// Círculo Silencioso · Servidor de video
//
// POST /functions/v1/video   { video_id }   (Authorization: Bearer <sesión del usuario>)
//   Verifica que el usuario tenga acceso al video y devuelve una URL firmada
//   (válida 4 horas) para el reproductor.
// GET  /functions/v1/video?t=<token>   (con cabecera Range)
//   Transmite el video desde el canal de Telegram por partes (1 MB por
//   petición), usando el bot vía MTProto (permite archivos de hasta 2 GB,
//   a diferencia de la Bot API, limitada a 20 MB).
//
// Secretos necesarios (Supabase → Edge Functions → Secrets):
//   TELEGRAM_API_ID, TELEGRAM_API_HASH (de https://my.telegram.org)
//   TELEGRAM_BOT_TOKEN (de @BotFather). El bot debe ser administrador del canal.
// Se despliega con verify_jwt = false: la autenticación se hace aquí dentro.

import { createClient } from "npm:@supabase/supabase-js@2";
import { Api, TelegramClient } from "npm:telegram@2";
import { StringSession } from "npm:telegram@2/sessions/index.js";
import bigInt from "npm:big-integer@1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API_ID = Number(Deno.env.get("TELEGRAM_API_ID") || 0);
const API_HASH = Deno.env.get("TELEGRAM_API_HASH") || "";
const BOT_TOKEN_CRUDO = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
// Tolera errores comunes al pegar el token: espacios, saltos de línea, comillas o el prefijo "bot"
const BOT_TOKEN = BOT_TOKEN_CRUDO.trim().replace(/^["'`]+|["'`]+$/g, "").trim().replace(/^bot(?=\d)/i, "");

const PARTE = 1024 * 1024;          // bytes por respuesta
const PEDIDO = 512 * 1024;          // tamaño de cada lectura a Telegram (divide 1 MB)
const VIGENCIA_SEG = 4 * 60 * 60;   // duración del enlace firmado

// Solo la app (Capacitor sirve la web desde https://localhost) y el servidor de pruebas local
const ORIGENES = new Set(["https://localhost", "http://localhost", "capacitor://localhost", "http://localhost:5180"]);
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "https://localhost",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-range, content-length, accept-ranges",
};

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

function json(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" } });
}
function conOrigen(req: Request) {
  const o = req.headers.get("Origin");
  if (o && ORIGENES.has(o)) CORS["Access-Control-Allow-Origin"] = o;
  else CORS["Access-Control-Allow-Origin"] = "https://localhost";
}

// ------------------------------------------------------------ token firmado
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const desdeB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
let claveHmac: CryptoKey | null = null;
async function hmac(datos: string) {
  claveHmac ??= await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", claveHmac, new TextEncoder().encode(datos))));
}
// Comparación en tiempo constante (evita adivinar la firma midiendo tiempos)
function iguales(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function firmar(carga: Record<string, unknown>) {
  const cuerpo = b64url(new TextEncoder().encode(JSON.stringify(carga)));
  return `${cuerpo}.${await hmac(cuerpo)}`;
}
async function verificar(token: string): Promise<{ v: string; u: string; exp: number } | null> {
  if (!token || token.length > 1000) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma || !iguales(await hmac(cuerpo), firma)) return null;
  try {
    const carga = JSON.parse(new TextDecoder().decode(desdeB64url(cuerpo)));
    return typeof carga.exp === "number" && carga.exp > Date.now() / 1000 ? carga : null;
  } catch { return null; }
}

// --------------------------------------------------------------- Telegram
let cliente: TelegramClient | null = null;
let conectando: Promise<TelegramClient> | null = null;

async function telegram(): Promise<TelegramClient> {
  if (cliente && cliente.connected) return cliente;
  conectando ??= (async () => {
    const { data } = await admin.from("sistema_kv").select("valor").eq("clave", "telegram_sesion").maybeSingle();
    const sesion = new StringSession(data?.valor || "");
    const c = new TelegramClient(sesion, API_ID, API_HASH, { connectionRetries: 3 });
    c.setLogLevel("error" as never);
    await c.start({ botAuthToken: BOT_TOKEN });
    const guardada = sesion.save() as unknown as string;
    if (guardada && guardada !== data?.valor) {
      await admin.from("sistema_kv").upsert({ clave: "telegram_sesion", valor: guardada, actualizado_en: new Date().toISOString() });
    }
    cliente = c;
    return c;
  })().finally(() => { conectando = null; });
  return conectando;
}

type Archivo = { doc: Api.Document; hasta: number };
const cacheArchivos = new Map<string, Archivo>();

async function documento(videoId: string, renovar = false): Promise<Api.Document> {
  const c = cacheArchivos.get(videoId);
  if (c && !renovar && c.hasta > Date.now()) return c.doc;

  const { data: ref } = await admin.from("videos_telegram").select("*").eq("video_id", videoId).maybeSingle();
  if (!ref) throw new Error("SIN_ENLACE");
  const tg = await telegram();
  const peer = ref.telegram_canal
    ? ref.telegram_canal
    : new Api.InputPeerChannel({ channelId: bigInt(String(ref.telegram_chat_id).replace(/^-100/, "")), accessHash: bigInt.zero });
  const [msg] = await tg.getMessages(peer as never, { ids: [Number(ref.telegram_message_id)] });
  const doc = msg?.media && "document" in msg.media ? (msg.media.document as Api.Document) : null;
  if (!doc || !(doc instanceof Api.Document)) throw new Error("NO_ES_VIDEO");

  cacheArchivos.set(videoId, { doc, hasta: Date.now() + 30 * 60 * 1000 });
  if (!ref.tamano_bytes) {
    await admin.from("videos_telegram").update({ tamano_bytes: Number(doc.size) }).eq("video_id", videoId);
  }
  return doc;
}

async function leer(doc: Api.Document, desde: number, hasta: number): Promise<Uint8Array> {
  const tg = await telegram();
  const inicio = desde - (desde % PEDIDO);
  const partes = Math.ceil((hasta + 1 - inicio) / PEDIDO);
  const trozos: Uint8Array[] = [];
  for await (const trozo of tg.iterDownload({
    file: new Api.InputDocumentFileLocation({
      id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: "",
    }),
    offset: bigInt(inicio),
    requestSize: PEDIDO,
    limit: partes,
    dcId: doc.dcId,
    fileSize: doc.size,
  })) {
    trozos.push(new Uint8Array(trozo as unknown as ArrayBuffer));
  }
  const total = new Uint8Array(trozos.reduce((n, t) => n + t.length, 0));
  let p = 0;
  for (const t of trozos) { total.set(t, p); p += t.length; }
  return total.subarray(desde - inicio, hasta + 1 - inicio);
}

// ---------------------------------------------------------------- rutas
async function pedirEnlace(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const usuario = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: u } = await usuario.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!u?.user) return json({ error: "Sesión no válida" }, 401);

  const { video_id } = await req.json().catch(() => ({}));
  if (typeof video_id !== "string" || !/^[0-9a-f-]{36}$/i.test(video_id)) return json({ error: "Falta video_id" }, 400);
  const { data: acceso, error } = await usuario.rpc("tiene_acceso", { p_video_id: video_id });
  if (error) return json({ error: error.message }, 400);
  if (!acceso) return json({ error: "No tienes acceso a este video" }, 403);

  const { data: ref } = await admin.from("videos_telegram").select("video_id").eq("video_id", video_id).maybeSingle();
  if (!ref) return json({ error: "Este video aún no tiene archivo vinculado" }, 404);
  if (!API_ID || !API_HASH || !BOT_TOKEN) return json({ error: "El servidor de video aún no está configurado" }, 503);

  const token = await firmar({ v: video_id, u: u.user.id, exp: Math.floor(Date.now() / 1000) + VIGENCIA_SEG });
  return json({ url: `${SUPABASE_URL}/functions/v1/video?t=${encodeURIComponent(token)}` });
}

// Estado de la cuenta (se consulta como máximo una vez por minuto por usuario)
const cacheActivos = new Map<string, { ok: boolean; hasta: number }>();
async function cuentaActiva(uid: string) {
  const c = cacheActivos.get(uid);
  if (c && c.hasta > Date.now()) return c.ok;
  const { data } = await admin.from("perfiles").select("activo").eq("id", uid).maybeSingle();
  const ok = !!data?.activo;
  cacheActivos.set(uid, { ok, hasta: Date.now() + 60_000 });
  if (cacheActivos.size > 5000) cacheActivos.clear();
  return ok;
}

async function transmitir(req: Request) {
  const carga = await verificar(new URL(req.url).searchParams.get("t") || "");
  if (!carga) return new Response("Enlace vencido", { status: 403, headers: CORS });
  if (!(await cuentaActiva(carga.u))) return new Response("Cuenta no disponible", { status: 403, headers: CORS });

  let doc: Api.Document;
  try { doc = await documento(carga.v); }
  catch (e) {
    console.error("documento", e);
    return new Response("Video no disponible", { status: 404, headers: CORS });
  }
  const tamano = Number(doc.size);
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("Range") || "");
  let desde = m && m[1] ? Number(m[1]) : 0;
  let hasta = m && m[2] ? Number(m[2]) : desde + PARTE - 1;
  if (m && !m[1] && m[2]) { desde = Math.max(0, tamano - Number(m[2])); hasta = tamano - 1; } // bytes=-N
  hasta = Math.min(hasta, desde + PARTE - 1, tamano - 1);
  if (desde >= tamano) {
    return new Response(null, { status: 416, headers: { ...CORS, "Content-Range": `bytes */${tamano}` } });
  }

  let datos: Uint8Array;
  try { datos = await leer(doc, desde, hasta); }
  catch (e) {
    // La referencia del archivo vence cada cierto tiempo: se renueva y se reintenta una vez
    if (String(e).includes("FILE_REFERENCE")) {
      doc = await documento(carga.v, true);
      datos = await leer(doc, desde, hasta);
    } else {
      console.error("leer", e);
      return new Response("Error leyendo el video", { status: 502, headers: CORS });
    }
  }
  return new Response(datos, {
    status: 206,
    headers: {
      ...CORS,
      "Content-Type": doc.mimeType || "video/mp4",
      "Content-Length": String(datos.length),
      "Content-Range": `bytes ${desde}-${desde + datos.length - 1}/${tamano}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": "inline",
    },
  });
}

Deno.serve(async (req) => {
  conOrigen(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.method === "POST") return await pedirEnlace(req);
    if (req.method === "GET" || req.method === "HEAD") return await transmitir(req);
    return json({ error: "Método no permitido" }, 405);
  } catch (e) {
    console.error(e);
    return json({ error: "Error interno" }, 500);
  }
});
