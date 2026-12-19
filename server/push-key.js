/* npm run push-key: makes the site's key for order alerts. Put the same value in .env (on the café computer)
   and in Vercel > Settings > Environment Variables. Changing it later makes customers allow alerts again. */
import { makeKeys } from "./push.js";

console.log(`\n  VAPID_PRIVATE_KEY=${makeKeys().d}\n\n  Keep it secret, like the Supabase secret key.\n`);
