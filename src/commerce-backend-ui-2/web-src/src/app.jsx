import React from 'react';
import { createExtensionApp } from '@adobe/aio-commerce-lib-admin-ui/web';
import { HistoryView } from './history-view.jsx';

createExtensionApp({ menu: <HistoryView />, metadata: { extensionId: 'customer-welcome-notifier' } });
