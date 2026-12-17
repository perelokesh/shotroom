import { defineConfig } from 'vite';
import { PRODUCT_NAME } from '../../packages/shared/src/brand.ts';

// %VITE_APP_URL% in index.html is where "Sign in" and "Start your studio" lead: the web app.
// Set it when building for a hosted site; locally the web app runs on port 5173.
process.env.VITE_APP_URL ??= 'http://localhost:5173';
// %VITE_PRODUCT_NAME% is the product's name, from the one constant in packages/shared/src/brand.ts.
process.env.VITE_PRODUCT_NAME = PRODUCT_NAME;

export default defineConfig({});
