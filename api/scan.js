```javascript
/**
 * Vercel Serverless Function: /api/scan
 * Riceve la foto delle cartelle in base64 dal frontend e interroga Gemini AI
 * usando la chiave segreta salvata nelle Environment Variables di Vercel (GEMINI_API_KEY).
 *
 * Nessuna dipendenza esterna richiesta: usa il fetch nativo di Node.js su Vercel.
 */

module.exports = async function handler(req, res) {
    // Intestazioni base per rispondere sempre in JSON
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Metodo non consentito. Usa POST.' });
    }

    // 1. Recupera la chiave segreta configurata su Vercel
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(500).json({
            error: 'Chiave GEMINI_API_KEY mancante su Vercel. Aggiungila in Settings > Environment Variables e rifai il Deploy.'
        });
    }

    try {
        // 2. Legge e valida il payload inviato dal browser
        const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        const { imageBase64, mimeType = 'image/jpeg', cardCount = '6' } = body;

        if (!imageBase64 || typeof imageBase64 !== 'string') {
            return res.status(400).json({ error: 'Immagine mancante o non valida.' });
        }

        const expectedCards = cardCount === '1' ? 1 : 6;

        // 3. Prompt strutturato specifico per le cartelle della Tombola Napoletana
        const prompt = [
            `Analizza questa foto di ${expectedCards === 1 ? '1 cartella' : 'una serie di cartelle (di solito 6)'} della Tombola Napoletana.`,
            'Ogni cartella ha esattamente 3 righe e ogni riga contiene esattamente 5 numeri interi da 1 a 90 in ordine crescente da sinistra a destra.',
            'Ignora completamente i disegni della Smorfia, le scritte e le caselle vuote.',
            'Fai molta attenzione a non unire due numeri vicini (es. 56 e 68 sono due numeri separati, non 5668).',
            'Ordina le cartelle dall alto verso il basso e da sinistra verso destra.',
            'Restituisci SOLO un oggetto JSON valido con questa esatta struttura:',
            '{"cards":[{"id":1,"rows":[[n1,n2,n3,n4,n5],[n1,n2,n3,n4,n5],[n1,n2,n3,n4,n5]]}]}'
        ].join('\n');

        // 4. Chiamata REST a Gemini 2.5 Flash con output JSON forzato
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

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

        // 5. Estrae e pulisce il JSON restituito dal modello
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

        // 6. Normalizza la struttura (3 righe x 5 numeri 1..90)
        const normalizedCards = parsed.cards.slice(0, 6).map((card, idx) => {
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
```
