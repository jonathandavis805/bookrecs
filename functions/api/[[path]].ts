import { handleApi } from "../../src/api";
import { setGoogleBooksKey } from "../../src/googlebooks";

interface Env {
  DB: D1Database;
  GOOGLE_BOOKS_API_KEY?: string;
}

// The web app is served from the same origin, so no CORS headers are needed.
export const onRequest: PagesFunction<Env> = async ({ env, request }) => {
  setGoogleBooksKey(env.GOOGLE_BOOKS_API_KEY);
  try {
    return await handleApi(env.DB, request);
  } catch (err) {
    console.error("API error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
};
