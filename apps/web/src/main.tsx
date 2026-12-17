import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { App } from './App';
import { ResetPasswordPage } from './auth/ResetPasswordPage';
import { ClientGallery } from './gallery/ClientGallery';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Clients: no login, the token is the key. */}
        <Route path="/s/:token" element={<ClientGallery />} />
        {/* The same gallery under the studio's address, where its own host name is not set up. */}
        <Route path="/g/:slug/s/:token" element={<ClientGallery />} />
        {/* From the password email. Works without a login. */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        {/* The studio's own screens. */}
        <Route path="/*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
