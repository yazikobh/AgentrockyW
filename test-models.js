require('dotenv').config();

async function listModels() {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        console.error('No API key found in .env');
        return;
    }

    try {
        const response = await fetch('https://api.openai.com/v1/models', {
            headers: {
                Authorization: `Bearer ${apiKey}`
            }
        });

        if (!response.ok) {
            console.error(`Error: ${response.status} ${response.statusText}`);
            const data = await response.text();
            console.error(data);
            return;
        }

        const data = await response.json();
        const preferred = ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1'];
        const modelIds = data.data.map((model) => model.id).sort();

        console.log('Available models:');
        modelIds.forEach((id) => {
            const marker = preferred.includes(id) ? '  <- recomendado' : '';
            console.log(`- ${id}${marker}`);
        });

        const suggestedModel = preferred.find((id) => modelIds.includes(id));
        if (suggestedModel) {
            console.log(`\nUsa este valor en .env: OPENAI_MODEL=${suggestedModel}`);
        } else {
            const firstGptModel = modelIds.find((id) => id.startsWith('gpt-'));
            if (firstGptModel) {
                console.log(`\nUsa este valor en .env: OPENAI_MODEL=${firstGptModel}`);
            }
        }
    } catch (e) {
        console.error(e);
    }
}

listModels();
