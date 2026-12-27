import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './index.css';
import App from './App';
import { ToastProvider } from './components/Toast';
import { AuthProvider } from './context/AuthContext';
import GlobalBackdrop from './components/GlobalBackdrop';
import TouchRipple from './components/TouchRipple';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <GlobalBackdrop />
      <TouchRipple />
      <div className="relative z-10 h-full">
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </div>
    </BrowserRouter>
  </StrictMode>
);
