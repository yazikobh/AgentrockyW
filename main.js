require('dotenv').config();
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const OpenAI = require('openai');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');

const CONTACTS_PATH = path.join(__dirname, 'contacts.json');
const AUTO_REPLY_SETTINGS_PATH = path.join(__dirname, 'auto-reply-settings.json');
const AUTO_REPLY_MEMORY_PATH = path.join(__dirname, 'auto-reply-memory.json');
const MAX_MEMORY_MESSAGES = 20;

let mainWindow;
let openaiClient;
let waClient;
let waReady = false;

function getRequestedModel() {
    return process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
}

function readJsonFile(filePath, fallbackValue) {
    try {
        if (!fs.existsSync(filePath)) {
            return fallbackValue;
        }

        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
        console.warn(`No se pudo leer ${path.basename(filePath)}:`, error.message);
        return fallbackValue;
    }
}

function writeJsonFile(filePath, value) {
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function normalizePhoneNumber(phoneNumber) {
    return String(phoneNumber || '').replace(/\D/g, '');
}

function getContactsMap() {
    return readJsonFile(CONTACTS_PATH, {});
}

function getNormalizedContactsMap() {
    const contactsMap = getContactsMap();
    const normalized = {};

    for (const [name, value] of Object.entries(contactsMap)) {
        if (typeof value === 'string') {
            normalized[name] = {
                number: normalizePhoneNumber(value),
                autoReply: false
            };
            continue;
        }

        normalized[name] = {
            number: normalizePhoneNumber(value?.number || ''),
            autoReply: Boolean(value?.autoReply)
        };
    }

    return normalized;
}

function getContactsForUi() {
    return Object.entries(getNormalizedContactsMap())
        .map(([name, contact]) => ({
            name,
            number: contact.number,
            autoReply: Boolean(contact.autoReply)
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

function buildUniqueContactName(baseName, contactsMap, phoneNumber) {
    const trimmedBase = String(baseName || '').trim() || phoneNumber;
    let candidate = trimmedBase;
    let suffix = 2;

    while (
        contactsMap[candidate] &&
        normalizePhoneNumber(
            typeof contactsMap[candidate] === 'string'
                ? contactsMap[candidate]
                : contactsMap[candidate]?.number
        ) !== phoneNumber
    ) {
        candidate = `${trimmedBase} ${suffix}`;
        suffix += 1;
    }

    return candidate;
}

function ensureContactExists(displayName, phoneNumber) {
    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    if (!normalizedPhone) {
        return null;
    }

    const rawContacts = getContactsMap();

    for (const [name, value] of Object.entries(rawContacts)) {
        const currentNumber = normalizePhoneNumber(typeof value === 'string' ? value : value?.number);
        if (currentNumber === normalizedPhone) {
            return name;
        }
    }

    const contactName = buildUniqueContactName(displayName, rawContacts, normalizedPhone);
    rawContacts[contactName] = {
        number: normalizedPhone,
        autoReply: false
    };
    writeJsonFile(CONTACTS_PATH, rawContacts);
    return contactName;
}

function getContactsString() {
    const contacts = getNormalizedContactsMap();
    const promptContacts = {};

    for (const [name, value] of Object.entries(contacts)) {
        promptContacts[name] = value.number;
    }

    return JSON.stringify(promptContacts, null, 2);
}

function getAutoReplySettings() {
    return readJsonFile(AUTO_REPLY_SETTINGS_PATH, { contacts: {} });
}

function saveAutoReplySettings(settings) {
    writeJsonFile(AUTO_REPLY_SETTINGS_PATH, settings);
}

function getAutoReplyMemory() {
    return readJsonFile(AUTO_REPLY_MEMORY_PATH, {});
}

function saveAutoReplyMemory(memory) {
    writeJsonFile(AUTO_REPLY_MEMORY_PATH, memory);
}

function findContactNameByNumber(phoneNumber) {
    const normalizedTarget = normalizePhoneNumber(phoneNumber);

    for (const [name, contact] of Object.entries(getNormalizedContactsMap())) {
        if (contact.number === normalizedTarget) {
            return name;
        }
    }

    return null;
}

function findContactNumberByNameOrNumber(identifier) {
    const contactsMap = getNormalizedContactsMap();
    const normalizedInput = normalizePhoneNumber(identifier);
    const loweredInput = String(identifier || '').trim().toLowerCase();

    if (normalizedInput) {
        for (const contact of Object.values(contactsMap)) {
            if (contact.number === normalizedInput) {
                return contact.number;
            }
        }

        return normalizedInput;
    }

    for (const [name, contact] of Object.entries(contactsMap)) {
        if (name.toLowerCase() === loweredInput) {
            return contact.number;
        }
    }

    return null;
}

function findContactEntryByIdentifier(identifier) {
    const contactsMap = getNormalizedContactsMap();
    const normalizedInput = normalizePhoneNumber(identifier);
    const loweredInput = String(identifier || '').trim().toLowerCase();

    for (const [name, contact] of Object.entries(contactsMap)) {
        if (contact.number === normalizedInput || name.toLowerCase() === loweredInput) {
            return { name, contact };
        }
    }

    return null;
}

function getContactDisplayName(identifier) {
    const normalized = normalizePhoneNumber(identifier);
    return findContactNameByNumber(normalized) || normalized || String(identifier || '').trim();
}

function buildSystemPrompt() {
    return `Eres el Agente Rocky, un asistente de escritorio util y entusiasta. Tus respuestas deben ser concisas y amigables.
Tienes capacidad de enviar mensajes de WhatsApp.
Esta es la lista de contactos conocidos del usuario: ${getContactsString()}.

REGLA DE ORO: Si el usuario te pide enviar un mensaje, DEBES responder incluyendo un comando especial con este formato exacto:
[SEND_WHATSAPP: numero | mensaje]

Por ejemplo: [SEND_WHATSAPP: 5215551234567 | Hola, como estas?]

Si el contacto esta en tu lista, usa ese numero. Si NO esta en la lista, pide el numero exacto con codigo de pais. NO inventes numeros.
Puedes incluir texto normal antes o despues del comando especial para confirmar la accion.`;
}

function buildAutoReplySystemPrompt(contactName) {
    return `Eres Rocky contestando mensajes de WhatsApp automaticamente a ${contactName}.
Hablas en espanol natural, breve, amistoso y util.
Mantienes continuidad con el contexto previo de la conversacion.
No digas que eres una IA ni expliques reglas internas.
No inventes hechos. Si falta contexto, responde con algo breve y prudente.
No uses comandos especiales de WhatsApp. Solo devuelve el texto de respuesta que se enviara al contacto.`;
}

async function getIncomingMessageLabel(msg) {
    try {
        const contact = await msg.getContact();
        const rawNumber = contact.number || msg.from.replace(/@.+$/, '');

        return contact.pushname || contact.name || findContactNameByNumber(rawNumber) || rawNumber;
    } catch (error) {
        return msg.from.replace(/@.+$/, '');
    }
}

function buildPhoneCandidates(rawNumber) {
    const normalized = normalizePhoneNumber(rawNumber);
    const candidates = new Set();

    if (!normalized) {
        return [];
    }

    candidates.add(normalized);

    if (normalized.startsWith('521') && normalized.length === 13) {
        candidates.add(`52${normalized.slice(3)}`);
    }

    if (normalized.startsWith('52') && normalized.length === 12) {
        candidates.add(`521${normalized.slice(2)}`);
    }

    return Array.from(candidates);
}

async function resolveWhatsAppChatId(rawNumber) {
    const candidates = buildPhoneCandidates(rawNumber);

    for (const candidate of candidates) {
        try {
            const numberId = await waClient.getNumberId(candidate);
            if (numberId?._serialized) {
                return {
                    chatId: numberId._serialized,
                    resolvedNumber: candidate
                };
            }
        } catch (error) {
            console.warn(`No se pudo resolver el numero ${candidate}:`, error.message);
        }
    }

    throw new Error(
        `No se encontro una cuenta de WhatsApp valida para ${rawNumber}. Prueba con otro formato o verifica que el contacto tenga WhatsApp.`
    );
}

async function resolveOpenAIModel() {
    const requestedModel = getRequestedModel();

    try {
        const modelsPage = await openaiClient.models.list();
        const availableModels = new Set(modelsPage.data.map((model) => model.id));
        const preferredModels = [
            requestedModel,
            'gpt-4o-mini',
            'gpt-4.1-mini',
            'gpt-4o',
            'gpt-4.1',
            'gpt-3.5-turbo'
        ].filter(Boolean);

        for (const model of preferredModels) {
            if (availableModels.has(model)) {
                return model;
            }
        }

        const firstGptModel = modelsPage.data.find((model) => model.id.startsWith('gpt-'));
        if (firstGptModel) {
            return firstGptModel.id;
        }
    } catch (error) {
        console.warn('No se pudo resolver automaticamente el modelo de OpenAI:', error.message);
    }

    return requestedModel;
}

async function createAssistantResponse(messages) {
    const selectedModel = await resolveOpenAIModel();
    const completion = await openaiClient.chat.completions.create({
        model: selectedModel,
        messages
    });

    return {
        model: selectedModel,
        text: completion.choices[0]?.message?.content?.trim() || ''
    };
}

function getAutoReplyStatusByNumber(phoneNumber) {
    const contactEntry = findContactEntryByIdentifier(phoneNumber);
    if (contactEntry) {
        return Boolean(contactEntry.contact.autoReply);
    }

    const settings = getAutoReplySettings();
    return Boolean(settings.contacts?.[normalizePhoneNumber(phoneNumber)]?.enabled);
}

function setAutoReplyStatus(phoneNumber, enabled) {
    const normalized = normalizePhoneNumber(phoneNumber);
    const rawContacts = getContactsMap();
    const contactEntry = findContactEntryByIdentifier(normalized);

    if (contactEntry && rawContacts[contactEntry.name] !== undefined) {
        rawContacts[contactEntry.name] = {
            number: normalized,
            autoReply: enabled
        };
        writeJsonFile(CONTACTS_PATH, rawContacts);
        return;
    }

    const settings = getAutoReplySettings();

    if (!settings.contacts) {
        settings.contacts = {};
    }

    settings.contacts[normalized] = {
        enabled,
        label: getContactDisplayName(normalized),
        updatedAt: new Date().toISOString()
    };

    saveAutoReplySettings(settings);
}

function setContactAutoReplyByName(name, enabled) {
    const rawContacts = getContactsMap();
    const existingValue = rawContacts[name];

    if (existingValue === undefined) {
        throw new Error(`No existe el contacto ${name}.`);
    }

    if (typeof existingValue === 'string') {
        rawContacts[name] = {
            number: normalizePhoneNumber(existingValue),
            autoReply: enabled
        };
    } else {
        rawContacts[name] = {
            number: normalizePhoneNumber(existingValue?.number || ''),
            autoReply: enabled
        };
    }

    writeJsonFile(CONTACTS_PATH, rawContacts);
}

function appendAutoReplyMemory(phoneNumber, role, content) {
    const normalized = normalizePhoneNumber(phoneNumber);
    const memory = getAutoReplyMemory();
    const history = memory[normalized] || [];

    history.push({
        role,
        content,
        timestamp: new Date().toISOString()
    });

    memory[normalized] = history.slice(-MAX_MEMORY_MESSAGES);
    saveAutoReplyMemory(memory);
}

function getAutoReplyMessages(phoneNumber, incomingText) {
    const normalized = normalizePhoneNumber(phoneNumber);
    const contactName = getContactDisplayName(normalized);
    const memory = getAutoReplyMemory();
    const history = memory[normalized] || [];

    return [
        { role: 'system', content: buildAutoReplySystemPrompt(contactName) },
        ...history.map((entry) => ({
            role: entry.role,
            content: entry.content
        })),
        { role: 'user', content: incomingText }
    ];
}

async function handleAutoReplyForIncomingMessage(msg, sender, text) {
    const phoneNumber = normalizePhoneNumber(msg.from.replace(/@.+$/, ''));
    const autoReplyEnabled = getAutoReplyStatusByNumber(phoneNumber);

    if (!openaiClient || !waReady || !autoReplyEnabled) {
        if (mainWindow) {
            mainWindow.webContents.send('tool-status', `Autorespuesta desactivada para ${sender}.`);
        }
        return;
    }

    appendAutoReplyMemory(phoneNumber, 'user', text);

    try {
        if (mainWindow) {
            mainWindow.webContents.send('tool-status', `Autorespondiendo a ${sender}...`);
        }

        const { text: replyText, model } = await createAssistantResponse(getAutoReplyMessages(phoneNumber, text));
        if (!replyText) {
            return;
        }

        await waClient.sendMessage(msg.from, replyText);
        appendAutoReplyMemory(phoneNumber, 'assistant', replyText);

        if (mainWindow) {
            mainWindow.webContents.send('tool-status', `Autorespuesta enviada a ${sender} con ${model}.`);
            mainWindow.webContents.send('wa-incoming-message', {
                sender: 'Rocky auto',
                text: `Le respondi a ${sender}: ${replyText}`
            });
        }
    } catch (error) {
        console.error('Auto-reply error:', error);
        if (mainWindow) {
            mainWindow.webContents.send('tool-status', `Error de autorespuesta para ${sender}: ${error.message}`);
        }
    }
}

function listEnabledAutoReplies() {
    const contactEnabled = Object.entries(getNormalizedContactsMap())
        .filter(([, contact]) => contact.autoReply)
        .map(([name, contact]) => `- ${name} (${contact.number})`);

    const settings = getAutoReplySettings();
    const legacyEnabled = Object.entries(settings.contacts || {})
        .filter(([, config]) => config.enabled)
        .map(([phoneNumber]) => `- ${getContactDisplayName(phoneNumber)} (${phoneNumber})`);

    const enabledContacts = [...new Set([...contactEnabled, ...legacyEnabled])];

    if (!enabledContacts.length) {
        return 'No hay contactos con autorespuesta activada.';
    }

    return `Autorespuesta activa para:\n${enabledContacts.join('\n')}`;
}

function handleAutoReplyControlCommand(message) {
    const trimmed = String(message || '').trim();

    let match = trimmed.match(/^(activar|encender|prender)\s+autorespuesta\s+(?:para\s+)?(.+)$/i);
    if (match) {
        const identifier = match[2].trim();
        const phoneNumber = findContactNumberByNameOrNumber(identifier);

        if (!phoneNumber) {
            return { text: `No encontre el contacto "${identifier}" en contacts.json.` };
        }

        setAutoReplyStatus(phoneNumber, true);
        return { text: `Autorespuesta activada para ${getContactDisplayName(phoneNumber)}.` };
    }

    match = trimmed.match(/^(desactivar|apagar|quitar)\s+autorespuesta\s+(?:para\s+)?(.+)$/i);
    if (match) {
        const identifier = match[2].trim();
        const phoneNumber = findContactNumberByNameOrNumber(identifier);

        if (!phoneNumber) {
            return { text: `No encontre el contacto "${identifier}" en contacts.json.` };
        }

        setAutoReplyStatus(phoneNumber, false);
        return { text: `Autorespuesta desactivada para ${getContactDisplayName(phoneNumber)}.` };
    }

    match = trimmed.match(/^(estado|ver)\s+autorespuesta\s+(?:de\s+|para\s+)?(.+)$/i);
    if (match) {
        const identifier = match[2].trim();
        const phoneNumber = findContactNumberByNameOrNumber(identifier);

        if (!phoneNumber) {
            return { text: `No encontre el contacto "${identifier}" en contacts.json.` };
        }

        return {
            text: `La autorespuesta para ${getContactDisplayName(phoneNumber)} esta ${getAutoReplyStatusByNumber(phoneNumber) ? 'ACTIVADA' : 'DESACTIVADA'}.`
        };
    }

    if (/^(listar|ver)\s+autorespuestas$/i.test(trimmed)) {
        return { text: listEnabledAutoReplies() };
    }

    return null;
}

function initWhatsApp() {
    waClient = new Client({
        authStrategy: new LocalAuth(),
        puppeteer: { headless: true }
    });

    waClient.on('qr', async (qr) => {
        try {
            const url = await qrcode.toDataURL(qr);
            if (mainWindow) {
                mainWindow.webContents.send('wa-qr', url);
            }
        } catch (error) {
            console.error('Failed to generate QR code image', error);
        }
    });

    waClient.on('ready', () => {
        waReady = true;
        if (mainWindow) {
            mainWindow.webContents.send('wa-ready');
        }
    });

    waClient.on('auth_failure', (msg) => {
        console.error('WhatsApp Authentication failure', msg);
    });

    waClient.on('message', async (msg) => {
        if (msg.fromMe || msg.from === 'status@broadcast' || msg.from.endsWith('@g.us')) {
            return;
        }

        const sender = await getIncomingMessageLabel(msg);
        const phoneNumber = normalizePhoneNumber(msg.from.replace(/@.+$/, ''));
        const ensuredName = ensureContactExists(sender, phoneNumber) || sender;
        const text = (msg.body || '').trim() || '[mensaje sin texto]';

        if (mainWindow) {
            mainWindow.webContents.send('wa-incoming-message', { sender: ensuredName, text });
        }

        await handleAutoReplyForIncomingMessage(msg, ensuredName, text);
    });

    waClient.initialize();
}

function initOpenAI() {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey || apiKey === 'tu_api_key_aqui') {
        console.warn('OPENAI_API_KEY no esta configurada o es invalida.');
        return false;
    }

    openaiClient = new OpenAI({ apiKey });
    return true;
}

function createWindow() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;

    mainWindow = new BrowserWindow({
        width,
        height: 600,
        x: 0,
        y: height - 600,
        transparent: true,
        frame: false,
        alwaysOnTop: true,
        hasShadow: false,
        resizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    mainWindow.setIgnoreMouseEvents(true, { forward: true });
    mainWindow.loadFile('index.html');
}

app.whenReady().then(() => {
    initOpenAI();
    initWhatsApp();
    createWindow();

    app.on('activate', function () {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', function () {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

ipcMain.handle('send-message', async (event, message) => {
    if (!openaiClient) {
        return { error: 'OpenAI API no configurada. Por favor revisa el archivo .env' };
    }

    const autoReplyControl = handleAutoReplyControlCommand(message);
    if (autoReplyControl) {
        return autoReplyControl;
    }

    try {
        const { model, text: completionText } = await createAssistantResponse([
            { role: 'system', content: buildSystemPrompt() },
            { role: 'user', content: message }
        ]);

        mainWindow.webContents.send('tool-status', `Conectando con OpenAI (${model})...`);

        let responseText = completionText;
        const waMatch = responseText.match(/\[SEND_WHATSAPP:\s*([^|]+)\s*\|\s*([^\]]+)\]/i);

        if (waMatch) {
            const rawNumber = waMatch[1].trim();
            const waMessage = waMatch[2].trim();

            responseText = responseText.replace(waMatch[0], '').trim();

            if (!waReady) {
                return { text: `${responseText}\n\n*(Error interno: WhatsApp no esta vinculado o listo. Escanea el codigo QR primero.)*` };
            }

            mainWindow.webContents.send('tool-status', `Enviando WhatsApp a ${rawNumber}...`);

            try {
                const { chatId, resolvedNumber } = await resolveWhatsAppChatId(rawNumber);
                mainWindow.webContents.send('tool-status', `Numero resuelto en WhatsApp: ${resolvedNumber}`);

                const sendPromise = waClient.sendMessage(chatId, waMessage);
                const timeoutPromise = new Promise((_, reject) => {
                    setTimeout(() => reject(new Error('Tiempo de espera agotado')), 15000);
                });

                await Promise.race([sendPromise, timeoutPromise]);
                mainWindow.webContents.send('tool-status', 'WhatsApp enviado exitosamente.');
                return { text: responseText, toolExecuted: true };
            } catch (error) {
                mainWindow.webContents.send('tool-status', `Error de WhatsApp: ${error.message}`);
                return { text: `${responseText}\n\n*(Error interno al enviar WhatsApp: ${error.message})*` };
            }
        }

        return { text: responseText };
    } catch (error) {
        console.error('OpenAI Error:', error);

        if (error.code === 'model_not_found' || error.status === 403) {
            const requestedModel = getRequestedModel();
            return {
                error: `Tu proyecto de OpenAI no tiene acceso al modelo "${requestedModel}". Ejecuta "node test-models.js" para ver los modelos disponibles y luego agrega OPENAI_MODEL=<modelo_disponible> en tu .env.`
            };
        }

        return { error: error.message };
    }
});

ipcMain.on('quit-app', () => {
    app.quit();
});

ipcMain.on('set-ignore-mouse-events', (event, ignore) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
        win.setIgnoreMouseEvents(ignore, { forward: true });
    }
});

ipcMain.handle('get-contacts', async () => {
    return { contacts: getContactsForUi() };
});

ipcMain.handle('set-contact-auto-reply', async (event, payload) => {
    const contactName = String(payload?.name || '').trim();
    const enabled = Boolean(payload?.enabled);

    if (!contactName) {
        return { error: 'Nombre de contacto invalido.' };
    }

    try {
        setContactAutoReplyByName(contactName, enabled);
        return { contacts: getContactsForUi() };
    } catch (error) {
        return { error: error.message };
    }
});
