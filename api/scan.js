
/**
 * Vercel Serverless Function: /api/scan
 * Riceve la foto delle cartelle in base64 dal frontend e interroga Gemini AI
 * usando la chiave segreta salvata nelle Environment Variables di Vercel (GEMINI_API_KEY).
 *
 * Riconosce automaticamente qualsiasi numero di cartelle nella foto (da 1 fino a 18).
 */

module.exports = async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Metodo non consentito. Usa POST.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(500).json({
            error: 'Chiave GEMINI_API_KEY mancante su Vercel. Aggiungila in Settings > Environment Variables e rifai il Deploy.'
        });
    }

    try {
        const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        const { imageBase64, mimeType = 'image/jpeg', maxCards = 18 } = body;

        if (!imageBase64 || typeof imageBase64 !== 'string') {
            return res.status(400).json({ error: 'Immagine mancante o non valida.' });
        }

        const safeMax = Math.min(18, Math.max(1, parseInt(maxCards, 10) || 18));

        // Prompt libero: l'AI conta da sola quante cartelle sono presenti nella foto (1..18)
        const prompt = [
            `Analizza questa foto e conta autonomamente quante cartelle della Tombola Napoletana sono presenti (possono essere da 1 fino a un massimo di ${safeMax}).`,
            'Estrai TUTTE le cartelle visibili e leggibili nella foto.',
            'Ogni cartella ha esattamente 3 righe e ogni riga contiene esattamente 5 numeri interi da 1 a 90 in ordine crescente da sinistra a destra.',
            'Ignora completamente i disegni della Smorfia, le scritte e le caselle vuote.',
            'Fai molta attenzione a non unire due numeri vicini (es. 56 e 68 sono due numeri separati, non 5668).',
            'Ordina le cartelle dall alto verso il basso e da sinistra verso destra.',
            'Restituisci SOLO un oggetto JSON valido con questa esatta struttura:',
            '{"cards":[{"id":1,"rows":[[n1,n2,n3,n4,n5],[n1,n2,n3,n4,n5],[n1,n2,n3,n4,n5]]}]}'
        ].join('\n');

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;

        const geminiResponse = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{
                    parts: [
                        { text: prompt },
                        {
                            inline_data: {
                                mime_type: mimeType,
                                data: imageBase64
                            }
                        }
                    ]
                }],
                generationConfig: {
                    temperature: 0.1,
                    responseMimeType: 'application/json'
                }
            })
        });

        const geminiData = await geminiResponse.json();

        if (!geminiResponse.ok) {
            const msg = geminiData?.error?.message || `Errore Gemini (${geminiResponse.status})`;
            return res.status(502).json({ error: msg });
        }

        const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleanedText = rawText.replace(/```json|```/gi, '').trim();

        let parsed;
        try {
            parsed = JSON.parse(cleanedText);
        } catch (parseErr) {
            return res.status(502).json({ error: 'Risposta AI non leggibile come JSON. Riprova con una foto più nitida.' });
        }

        if (!parsed || !Array.isArray(parsed.cards) || parsed.cards.length === 0) {
            return res.status(422).json({ error: 'Nessuna cartella riconosciuta nella foto.' });
        }

        // Normalizza fino al limite tecnico di 18 cartelle
        const normalizedCards = parsed.cards.slice(0, safeMax).map((card, idx) => {
            const safeRows = [0, 1, 2].map(rIdx => {
                const srcRow = Array.isArray(card.rows?.[rIdx]) ? card.rows[rIdx] : [];
                const nums = srcRow
                    .map(n => parseInt(n, 10))
                    .filter(n => Number.isInteger(n) && n >= 1 && n <= 90)
                    .slice(0, 5);
                while (nums.length < 5) nums.push(0);
                return nums;
            });
            return { id: idx + 1, rows: safeRows };
        });

        return res.status(200).json({ cards: normalizedCards });
    } catch (err) {
        return res.status(500).json({ error: `Errore interno del server: ${err.message}` });
    }
};