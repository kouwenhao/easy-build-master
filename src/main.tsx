import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { initializeDesktop } from './desktop';
import './assets/icon/iconfont.css';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('app') as HTMLElement);

void initializeDesktop().then(() => {
  root.render(<React.StrictMode><App /></React.StrictMode>);
}).catch((error: unknown) => {
  root.render(
    <main className="surface-panel m-8 rounded-2xl p-6 text-primary-ui">
      <h1 className="text-lg font-semibold">应用启动失败</h1>
      <p className="mt-3 text-sm">{error instanceof Error ? error.message : String(error)}</p>
    </main>,
  );
});
