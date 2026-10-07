import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { DateSystemProvider } from './context/DateSystemContext';
import App from './App.jsx';
import MotionProvider from './components/motion/MotionProvider.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import './index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <DateSystemProvider>
        <MotionProvider><ToastProvider><App /></ToastProvider></MotionProvider>
      </DateSystemProvider>
    </BrowserRouter>
  </StrictMode>,
);
