import express from "express";
import dotenv from "dotenv";
import OpenAI from "openai";
import path from "path";
import { fileURLToPath } from "url";
import { createServer } from "http";
import { Server } from "socket.io";
import fs from 'fs/promises';
import crypto from 'crypto';

dotenv.config();

const app = express();
const server = createServer(app);
const io = new Server(server);

app.use(express.json());

// Configuración para servir archivos estáticos
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.static(path.join(__dirname, "public")));

// ================== SISTEMA DE SEGURIDAD ==================

// Almacén de API Keys
const validApiKeys = new Set();

// Cargar API Key inicial desde .env
if (process.env.INITIAL_API_KEY) {
    validApiKeys.add(process.env.INITIAL_API_KEY);
    console.log('API Key inicial cargada');
}

// Generar una API Key
function generateApiKey() {
    return crypto.randomBytes(32).toString('hex');
}

// Middleware de autenticación para WebSockets
const authenticateSocket = (socket, next) => {
    const apiKey = socket.handshake.auth.apiKey;
    
    if (!apiKey) {
        console.log('WebSocket: API Key no proporcionada');
        return next(new Error('API Key requerida'));
    }
    
    if (!validApiKeys.has(apiKey)) {
        console.log('WebSocket: API Key inválida');
        return next(new Error('API Key inválida'));
    }
    
    console.log('WebSocket: Cliente autenticado');
    next();
};

// Aplicar middleware de autenticación a WebSockets
io.use(authenticateSocket);

// ================== CONFIGURACIÓN AZURE OPENAI ==================

const client = new OpenAI({
    apiKey: process.env.AZURE_OPENAI_API_KEY,
    baseURL: `${process.env.AZURE_OPENAI_ENDPOINT}openai/deployments/${process.env.AZURE_OPENAI_DEPLOYMENT}`,
    defaultQuery: { 'api-version': process.env.AZURE_OPENAI_API_VERSION },
    defaultHeaders: { 'api-key': process.env.AZURE_OPENAI_API_KEY },
});

// ================== RUTAS DE SEGURIDAD ==================

// Ruta para generar una nueva API Key
app.get('/get-api-key', (req, res) => {
    const newApiKey = generateApiKey();
    validApiKeys.add(newApiKey);
    console.log('🔑 Nueva API Key generada');
    res.json({ apiKey: newApiKey });
});

// Ruta para revocar una API Key
app.post('/admin/revoke-key', (req, res) => {
    const { apiKey } = req.body;
    
    if (validApiKeys.delete(apiKey)) {
        res.json({ message: 'API Key revocada' });
    } else {
        res.status(404).json({ error: 'API Key no encontrada' });
    }
});

// ================== MIDDLEWARE DE SEGURIDAD ADICIONAL ==================

// Límite de tasa (Rate Limiting) simple
const requestCounts = new Map();

const rateLimit = (req, res, next) => {
    const ip = req.ip;
    const now = Date.now();
    const windowMs = 60000; // 1 minuto
    const maxRequests = 60; // 60 requests por minuto
    
    if (!requestCounts.has(ip)) {
        requestCounts.set(ip, []);
    }
    
    const requests = requestCounts.get(ip);
    const windowStart = now - windowMs;
    
    // Eliminar requests fuera de la ventana de tiempo
    while (requests.length > 0 && requests[0] < windowStart) {
        requests.shift();
    }
    
    // Verificar si excede el límite
    if (requests.length >= maxRequests) {
        return res.status(429).json({ 
            error: 'Demasiadas solicitudes. Intenta nuevamente en 1 minuto.' 
        });
    }
    
    // Agregar timestamp actual
    requests.push(now);
    next();
};

// Validación de entrada
const validateInput = (req, res, next) => {
    const { prompt } = req.body;
    
    if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Prompt inválido' });
    }
    
    // Validar longitud máxima
    if (prompt.length > 1000) {
        return res.status(400).json({ error: 'Prompt demasiado largo' });
    }
    
    // Validar caracteres peligrosos (básico)
    const dangerousPatterns = [
        /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
        /javascript:/gi,
        /on\w+\s*=/gi
    ];
    
    for (const pattern of dangerousPatterns) {
        if (pattern.test(prompt)) {
            return res.status(400).json({ error: 'Entrada contiene contenido peligroso' });
        }
    }
    
    next();
};

// Middleware de autenticación para rutas HTTP (FALTABA ESTA FUNCIÓN)
const authenticateApiKey = (req, res, next) => {
    const apiKey = req.headers['x-api-key'] || req.query.apiKey;
    
    if (!apiKey) {
        return res.status(401).json({ error: 'API Key requerida' });
    }
    
    if (!validApiKeys.has(apiKey)) {
        return res.status(403).json({ error: 'API Key inválida' });
    }
    
    next();
};

// ================== RUTAS PROTEGIDAS ==================

// Aplicar rate limiting y validación a la ruta de chat
app.post("/chat", rateLimit, validateInput, authenticateApiKey, async (req, res) => {
    try {
        const { prompt } = req.body;

        const response = await client.chat.completions.create({
            model: process.env.AZURE_OPENAI_DEPLOYMENT,
            messages: [
                { role: "system", content: "Eres un asistente útil y conciso." },
                { role: "user", content: prompt },
            ],
            max_tokens: 200,
        });

        res.json({ reply: response.choices[0].message.content });
    } catch (err) {
        console.error("Error:", err);
        res.status(500).json({ error: "Hubo un error procesando la solicitud." });
    }
});

// ================== WEBSOCKETS PROTEGIDOS ==================

// Función para guardar conversación
async function saveConversation(sessionId, messages) {
    try {
        const conversationsDir = path.join(__dirname, 'conversations');
        await fs.mkdir(conversationsDir, { recursive: true });
        const filePath = path.join(conversationsDir, `${sessionId}.json`);
        await fs.writeFile(filePath, JSON.stringify(messages, null, 2));
    } catch (error) {
        console.error('Error guardando conversación:', error);
    }
}

// Función para cargar conversación
async function loadConversation(sessionId) {
    try {
        const filePath = path.join(__dirname, 'conversations', `${sessionId}.json`);
        const data = await fs.readFile(filePath, 'utf-8');
        return JSON.parse(data);
    } catch (error) {
        return [];
    }
}

io.on('connection', (socket) => {
    console.log('Usuario autenticado conectado:', socket.id);
    
    const sessionId = socket.id;
    let conversationHistory = [];

    socket.on('load_history', async () => {
        conversationHistory = await loadConversation(sessionId);
        socket.emit('conversation_history', conversationHistory);
    });

    socket.on('send_message', async (data) => {
        try {
            const { message, messageId } = data;
            
            // Validación de entrada para WebSocket
            if (!message || typeof message !== 'string' || message.length > 1000) {
                socket.emit('bot_response', {
                    messageId,
                    reply: 'Mensaje inválido.'
                });
                return;
            }

            conversationHistory.push({
                role: 'user',
                content: message,
                timestamp: new Date().toISOString()
            });

            socket.emit('bot_typing', { messageId });

            const response = await client.chat.completions.create({
                model: process.env.AZURE_OPENAI_DEPLOYMENT,
                messages: [
                    { role: "system", content: "Eres un asistente útil y conciso." },
                    ...conversationHistory
                ],
                max_tokens: 200,
            });

            const botReply = response.choices[0].message.content;

            conversationHistory.push({
                role: 'assistant',
                content: botReply,
                timestamp: new Date().toISOString()
            });

            await saveConversation(sessionId, conversationHistory);
            socket.emit('bot_response', { messageId, reply: botReply });

        } catch (error) {
            console.error('Error en WebSocket:', error);
            socket.emit('bot_response', {
                messageId: data.messageId,
                reply: 'Error: No pude procesar tu mensaje.'
            });
        }
    });

    socket.on('clear_history', async () => {
        conversationHistory = [];
        await saveConversation(sessionId, conversationHistory);
        socket.emit('history_cleared');
    });

    socket.on('disconnect', async () => {
        console.log('Usuario desconectado:', socket.id);
        await saveConversation(sessionId, conversationHistory);
    });
});

// Ruta principal (pública)
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Ruta de salud (pública)
app.get("/health", (req, res) => {
    res.json({ 
        status: "OK", 
        timestamp: new Date().toISOString(),
        security: "active"
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Servidor seguro corriendo en http://localhost:${PORT}`);
    console.log(`🔑 Número de API Keys válidas: ${validApiKeys.size}`);
});