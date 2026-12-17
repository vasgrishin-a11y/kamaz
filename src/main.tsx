import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';

const el = document.getElementById('root');
if (!el) throw new Error('Корневой элемент #root не найден');
createRoot(el).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
