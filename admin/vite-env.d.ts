/// <reference types="vite/client" />

// Values from .env that Vite hands to the browser (only VITE_ ones). See .env.example.
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_SITE_URL?: string; // the live site the table QR codes point to

}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
