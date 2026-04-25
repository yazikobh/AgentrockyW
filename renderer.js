const chatContainer = document.getElementById('chat-container');
const closeBtn = document.getElementById('close-btn');
const spriteContainer = document.getElementById('sprite-container');
const rockySprite = document.getElementById('rocky-sprite');
const chatLog = document.getElementById('chat-log');
const chatInput = document.getElementById('chat-input');
const speechBubble = document.getElementById('speech-bubble');
const voiceSelect = document.getElementById('voice-select');
const voiceToggle = document.getElementById('voice-toggle');
const contactsToggle = document.getElementById('contacts-toggle');
const contactsPanel = document.getElementById('contacts-panel');
const contactsList = document.getElementById('contacts-list');

let isChatOpen = false;
let isBusy = false;
let positionX = window.innerWidth / 2;
let facingRight = false;
let speechEnabled = true;
let preferredVoice = null;
let availableVoices = [];
let contactsPanelOpen = false;

function setupHover() {
    const interactiveElements = [spriteContainer, chatContainer];

    interactiveElements.forEach((element) => {
        element.addEventListener('mouseenter', () => {
            if (window.electronAPI?.setIgnoreMouseEvents) {
                window.electronAPI.setIgnoreMouseEvents(false);
            }
        });

        element.addEventListener('mouseleave', () => {
            if (window.electronAPI?.setIgnoreMouseEvents) {
                window.electronAPI.setIgnoreMouseEvents(true);
            }
        });
    });
}

function updatePosition() {
    if (!isChatOpen && !isBusy) {
        const speed = 1.0;

        if (facingRight) {
            positionX += speed;
            if (positionX > window.innerWidth - 100) {
                facingRight = false;
            }
        } else {
            positionX -= speed;
            if (positionX < 100) {
                facingRight = true;
            }
        }

        spriteContainer.style.left = `${positionX}px`;

        if (facingRight) {
            spriteContainer.classList.add('facing-right');
        } else {
            spriteContainer.classList.remove('facing-right');
        }

        if (!rockySprite.classList.contains('thinking')) {
            setRockyState('thinking');
        }
    } else if (!isBusy) {
        setRockyState('stand');
    }

    requestAnimationFrame(updatePosition);
}

function scrollToBottom() {
    chatLog.scrollTop = chatLog.scrollHeight;
}

function appendMessage(role, text) {
    const div = document.createElement('div');
    div.className = `message ${role}`;

    if (role === 'user') {
        div.innerHTML = `<span class="user-prefix">you></span>${text}`;
    } else if (role === 'assistant') {
        div.innerHTML = `<span class="assistant-prefix">rocky></span>${text}`;
    } else {
        div.textContent = text;
    }

    chatLog.appendChild(div);
    scrollToBottom();
}

function showSpeechBubble(text, duration = 3000) {
    speechBubble.textContent = text;
    speechBubble.classList.remove('hidden');

    setTimeout(() => {
        speechBubble.classList.add('hidden');
    }, duration);
}

function setRockyState(state) {
    rockySprite.classList.remove('stand', 'jazz', 'thinking');
    rockySprite.classList.add(state);
}

function updateVoiceToggleLabel() {
    if (!voiceToggle) {
        return;
    }

    voiceToggle.textContent = speechEnabled ? 'Voice: ON' : 'Voice: OFF';
    voiceToggle.setAttribute('aria-pressed', speechEnabled ? 'true' : 'false');
}

function updateContactsPanelState() {
    if (!contactsPanel || !contactsToggle) {
        return;
    }

    contactsPanel.classList.toggle('hidden', !contactsPanelOpen);
    contactsToggle.setAttribute('aria-pressed', contactsPanelOpen ? 'true' : 'false');
}

function getSavedVoiceName() {
    try {
        return window.localStorage.getItem('rockyVoiceName') || '';
    } catch (error) {
        return '';
    }
}

function saveVoiceName(name) {
    try {
        window.localStorage.setItem('rockyVoiceName', name || '');
    } catch (error) {
        // Ignore localStorage failures.
    }
}

function chooseDefaultVoice(voices) {
    const preferredNames = [
        'Microsoft Jorge',
        'Microsoft Dalia',
        'Google espanol',
        'Google US English',
        'Microsoft David',
        'Microsoft Sabina'
    ];

    return (
        voices.find((voice) => preferredNames.some((name) => voice.name.includes(name))) ||
        voices.find((voice) => voice.lang.toLowerCase().startsWith('es')) ||
        voices.find((voice) => voice.lang.toLowerCase().startsWith('en')) ||
        voices[0] ||
        null
    );
}

function populateVoiceSelect() {
    if (!voiceSelect) {
        return;
    }

    voiceSelect.innerHTML = '';

    if (!availableVoices.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'No voices';
        voiceSelect.appendChild(option);
        voiceSelect.disabled = true;
        return;
    }

    voiceSelect.disabled = false;

    availableVoices.forEach((voice) => {
        const option = document.createElement('option');
        option.value = voice.name;
        option.textContent = `${voice.name} (${voice.lang})`;
        voiceSelect.appendChild(option);
    });

    const savedVoiceName = getSavedVoiceName();
    const selectedVoice =
        availableVoices.find((voice) => voice.name === savedVoiceName) ||
        preferredVoice ||
        chooseDefaultVoice(availableVoices);

    preferredVoice = selectedVoice;
    voiceSelect.value = selectedVoice?.name || '';
}

function getRockyVoice() {
    if (!('speechSynthesis' in window)) {
        return null;
    }

    if (preferredVoice) {
        return preferredVoice;
    }

    availableVoices = window.speechSynthesis.getVoices();
    if (!availableVoices.length) {
        return null;
    }

    const savedVoiceName = getSavedVoiceName();
    preferredVoice =
        availableVoices.find((voice) => voice.name === savedVoiceName) ||
        chooseDefaultVoice(availableVoices);

    return preferredVoice;
}

function cleanTextForSpeech(text) {
    return text
        .replace(/\[SEND_WHATSAPP:[^\]]+\]/gi, '')
        .replace(/\*\((.*?)\)\*/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

function transformToRockySpeech(text) {
    let transformed = cleanTextForSpeech(text);
    const isQuestion = /\?$/.test(transformed) || /^(what|why|how|when|where|who|do|does|did|can|could|would|should|is|are|am)\b/i.test(transformed);

    transformed = transformed
        .replace(/\b(I am|I'm)\b/gi, 'I')
        .replace(/\bI don't\b/gi, 'No')
        .replace(/\bdo not\b/gi, 'no')
        .replace(/\bdoes not\b/gi, 'no')
        .replace(/\bdid not\b/gi, 'no')
        .replace(/\bthe\b/gi, '')
        .replace(/\ba\b/gi, '')
        .replace(/\ban\b/gi, '')
        .replace(/\byou are\b/gi, 'you')
        .replace(/\bwe are\b/gi, 'we')
        .replace(/\bit is\b/gi, 'it')
        .replace(/\bthat is\b/gi, 'that')
        .replace(/\s+/g, ' ')
        .replace(/\s+([,.!?])/g, '$1')
        .trim();

    if (isQuestion) {
        transformed = transformed.replace(/[?]+$/g, '').trim();
        if (!/question!?\s*$/i.test(transformed)) {
            transformed = `${transformed}, question?`;
        }
    }

    return transformed;
}

function speakAsRocky(text) {
    if (!speechEnabled || !('speechSynthesis' in window)) {
        return;
    }

    const spokenText = transformToRockySpeech(text);
    if (!spokenText) {
        return;
    }

    const utterance = new SpeechSynthesisUtterance(spokenText);
    const voice = getRockyVoice();

    if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
    } else {
        utterance.lang = 'es-MX';
    }

    utterance.rate = 0.94;
    utterance.pitch = 0.88;
    utterance.volume = 0.95;

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
}

function celebrateBriefly() {
    setRockyState('jazz');
    setTimeout(() => {
        if (!isBusy) {
            setRockyState('stand');
        }
    }, 1500);
}

function handleIncomingWhatsAppReply(payload) {
    const incomingText = `${payload.sender} te contesto: ${payload.text}`;
    appendMessage('assistant', incomingText);
    showSpeechBubble(`${payload.sender} te contesto`, 4000);
    speakAsRocky(incomingText);
    celebrateBriefly();
}

function renderContacts(contacts) {
    if (!contactsList) {
        return;
    }

    contactsList.innerHTML = '';

    if (!contacts.length) {
        const emptyState = document.createElement('div');
        emptyState.className = 'contacts-empty';
        emptyState.textContent = 'No hay contactos.';
        contactsList.appendChild(emptyState);
        return;
    }

    contacts.forEach((contact) => {
        const row = document.createElement('label');
        row.className = 'contact-row';

        const info = document.createElement('div');
        info.className = 'contact-info';

        const name = document.createElement('div');
        name.className = 'contact-name';
        name.textContent = contact.name;

        const number = document.createElement('div');
        number.className = 'contact-number';
        number.textContent = contact.number;

        info.appendChild(name);
        info.appendChild(number);

        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = Boolean(contact.autoReply);
        toggle.className = 'contact-toggle';
        toggle.addEventListener('change', async () => {
            toggle.disabled = true;
            const result = await window.electronAPI.setContactAutoReply(contact.name, toggle.checked);

            if (result.error) {
                appendMessage('error', result.error);
                toggle.checked = !toggle.checked;
                toggle.disabled = false;
                return;
            }

            renderContacts(result.contacts || []);
            appendMessage(
                'system',
                `Autorespuesta ${toggle.checked ? 'activada' : 'desactivada'} para ${contact.name}.`
            );
        });

        row.appendChild(info);
        row.appendChild(toggle);
        contactsList.appendChild(row);
    });
}

async function loadContactsPanel() {
    if (!window.electronAPI?.getContacts) {
        return;
    }

    const result = await window.electronAPI.getContacts();
    if (result?.contacts) {
        renderContacts(result.contacts);
    }
}

setupHover();
requestAnimationFrame(updatePosition);
updateVoiceToggleLabel();
updateContactsPanelState();

if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => {
        preferredVoice = null;
        availableVoices = window.speechSynthesis.getVoices();
        getRockyVoice();
        populateVoiceSelect();
    };
    availableVoices = window.speechSynthesis.getVoices();
    getRockyVoice();
    populateVoiceSelect();
}

loadContactsPanel();

spriteContainer.addEventListener('click', () => {
    isChatOpen = !isChatOpen;

    if (isChatOpen) {
        chatContainer.classList.remove('hidden');
        chatInput.focus();
        setRockyState('stand');
    } else {
        chatContainer.classList.add('hidden');
    }
});

closeBtn.addEventListener('click', () => {
    isChatOpen = false;
    chatContainer.classList.add('hidden');
});

if (contactsToggle) {
    contactsToggle.addEventListener('click', async () => {
        contactsPanelOpen = !contactsPanelOpen;
        updateContactsPanelState();
        if (contactsPanelOpen) {
            await loadContactsPanel();
        }
    });
}

if (voiceToggle) {
    voiceToggle.addEventListener('click', () => {
        speechEnabled = !speechEnabled;
        if (!speechEnabled && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }
        updateVoiceToggleLabel();
    });
}

if (voiceSelect) {
    voiceSelect.addEventListener('change', () => {
        const selectedName = voiceSelect.value;
        preferredVoice =
            availableVoices.find((voice) => voice.name === selectedName) ||
            chooseDefaultVoice(availableVoices);
        saveVoiceName(preferredVoice?.name || '');
    });
}

chatInput.addEventListener('keypress', async (event) => {
    if (event.key !== 'Enter' || chatInput.value.trim() === '') {
        return;
    }

    const text = chatInput.value.trim();
    chatInput.value = '';

    appendMessage('user', text);

    isBusy = true;
    setRockyState('thinking');
    showSpeechBubble('thinking...');

    try {
        const response = await window.electronAPI.sendMessage(text);

        if (response.error) {
            appendMessage('error', response.error);
            setRockyState('stand');
            showSpeechBubble('error!', 2000);
        } else {
            appendMessage('assistant', response.text);
            speakAsRocky(response.text);
            setRockyState('jazz');
            showSpeechBubble('done!', 2000);

            setTimeout(() => {
                isBusy = false;
                setRockyState('stand');
            }, 2000);
            return;
        }
    } catch (error) {
        appendMessage('error', 'Failed to communicate with main process.');
        setRockyState('stand');
    }

    isBusy = false;
});

if (window.electronAPI?.onWhatsAppEvent) {
    window.electronAPI.onWhatsAppEvent((type, payload) => {
        if (type === 'qr') {
            appendMessage('system', 'Escanea este QR para conectar WhatsApp:');
            const image = document.createElement('img');
            image.src = payload;
            image.style.maxWidth = '100%';
            image.style.borderRadius = '8px';
            image.style.marginTop = '10px';
            chatLog.appendChild(image);
            scrollToBottom();
            return;
        }

        if (type === 'ready') {
            appendMessage('system', 'WhatsApp esta conectado y listo!');
            return;
        }

        if (type === 'tool-status') {
            appendMessage('tool', `[Tool] ${payload}`);
            return;
        }

        if (type === 'incoming-message') {
            handleIncomingWhatsAppReply(payload);
        }
    });
}
