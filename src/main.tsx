import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// For the few rules in index.css that are for one system only.
document.documentElement.dataset.system = window.bdj.platform;

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
