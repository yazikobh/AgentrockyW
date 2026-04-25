const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    sendMessage: (message) => ipcRenderer.invoke('send-message', message),
    getContacts: () => ipcRenderer.invoke('get-contacts'),
    setContactAutoReply: (name, enabled) => ipcRenderer.invoke('set-contact-auto-reply', { name, enabled }),
    quitApp: () => ipcRenderer.send('quit-app'),
    setIgnoreMouseEvents: (ignore) => ipcRenderer.send('set-ignore-mouse-events', ignore),
    onWhatsAppEvent: (callback) => {
        ipcRenderer.on('wa-qr', (e, url) => callback('qr', url));
        ipcRenderer.on('wa-ready', () => callback('ready'));
        ipcRenderer.on('tool-status', (e, msg) => callback('tool-status', msg));
        ipcRenderer.on('wa-incoming-message', (e, payload) => callback('incoming-message', payload));
    }
});
