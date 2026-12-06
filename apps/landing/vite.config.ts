import { defineConfig } from 'vite';

// %VITE_APP_URL% in index.html is where "Sign in" and "Start your studio" lead: the web app.
// Set it when building for a hosted site; locally the web app runs on port 5173.
process.env.VITE_APP_URL ??= 'http://localhost:5173';

export default defineConfig({});
