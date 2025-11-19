// Obtener API Key del servidor
async function initializeChat() {
    try {
        // Obtener API Key del servidor
        const response = await fetch('/get-api-key');
        const data = await response.json();
        const API_KEY = data.apiKey;
        
        console.log('🔑 API Key obtenida');

        // Conectar al servidor WebSocket con autenticación
        const socket = io({
            auth: {
                apiKey: API_KEY
            }
        });

        // Inicializar eventos del socket
        initializeSocketEvents(socket);
        
    } catch (error) {
        console.error('Error inicializando chat:', error);
        document.getElementById('connectionStatus').textContent = 'Error de conexión';
    }
}

// Función para inicializar todos los eventos del socket
function initializeSocketEvents(socket) {
    // Elementos del DOM
    const chatMessages = document.getElementById('chatMessages');
    const userInput = document.getElementById('userInput');
    const sendButton = document.getElementById('sendButton');
    const typingIndicator = document.getElementById('typingIndicator');
    const connectionStatus = document.getElementById('connectionStatus');

    let welcomeMessageShown = false;

    // Manejo de errores de autenticación
    socket.on('connect_error', (error) => {
        console.error('Error de conexión:', error.message);
        connectionStatus.textContent = `Error: ${error.message}`;
        connectionStatus.style.color = '#ef4444';
        sendButton.disabled = true;
    });

    // Estado de la conexión
    socket.on('connect', () => {
        console.log('Conectado al servidor de forma segura');
        connectionStatus.textContent = 'Conectado de forma segura';
        connectionStatus.style.color = '#10b981';
        sendButton.disabled = false;
        
        // Solicitar historial de conversación
        socket.emit('load_history');
    });

    socket.on('disconnect', () => {
        console.log('Desconectado del servidor');
        connectionStatus.textContent = 'Desconectado';
        connectionStatus.style.color = '#ef4444';
    });

    // Recibir historial de conversación
    socket.on('conversation_history', (history) => {
        // Limpiar mensajes actuales (excepto bienvenida si está presente)
        const existingMessages = chatMessages.querySelectorAll('.message');
        
        // Si no hay historial y no hemos mostrado bienvenida, mostrar mensaje de bienvenida
        if (history.length === 0 && !welcomeMessageShown) {
            // Limpiar todo si hay mensajes existentes
            if (existingMessages.length > 0) {
                chatMessages.innerHTML = '';
            }
            showWelcomeMessage();
        } 
        // Si hay historial, reconstruirlo
        else if (history.length > 0) {
            // Limpiar mensajes existentes
            chatMessages.innerHTML = '';
            
            // Reconstruir historial
            history.forEach(msg => {
                if (msg.content && msg.content.trim() !== '') {
                    addMessage(msg.content, msg.role === 'user');
                }
            });
            welcomeMessageShown = true;
        }
    });

    // Función para mostrar mensaje de bienvenida
    function showWelcomeMessage() {
        addMessage('¡Hola! Soy tu asistente IA. ¿En qué puedo ayudarte hoy?');
        welcomeMessageShown = true;
    }

    // Función para agregar mensajes al chat
    function addMessage(content, isUser = false, messageId = null) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${isUser ? 'user' : 'bot'}`;
        if (messageId) {
            messageDiv.id = messageId;
        }
        
        const messageContent = document.createElement('div');
        messageContent.className = 'message-content';
        messageContent.textContent = content;
        
        const timestamp = document.createElement('div');
        timestamp.className = 'timestamp';
        timestamp.textContent = new Date().toLocaleTimeString('es-ES', { 
            hour: '2-digit', 
            minute: '2-digit' 
        });
        
        messageContent.appendChild(timestamp);
        messageDiv.appendChild(messageContent);
        chatMessages.appendChild(messageDiv);
        
        // Scroll al final
        chatMessages.scrollTop = chatMessages.scrollHeight;
        
        return messageDiv;
    }

    // Función para mostrar/ocultar el indicador de typing
    function showTypingIndicator(messageId) {
        typingIndicator.style.display = 'block';
        typingIndicator.id = `typing-${messageId}`;
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    function hideTypingIndicator(messageId) {
        const typingElement = document.getElementById(`typing-${messageId}`);
        if (typingElement) {
            typingElement.style.display = 'none';
        }
    }

    // Función para enviar mensaje
    function sendMessage() {
        const message = userInput.value.trim();
        if (!message) return;

        // Generar ID único para el mensaje
        const messageId = 'msg-' + Date.now();

        // Agregar mensaje del usuario
        addMessage(message, true, messageId);
        userInput.value = '';
        sendButton.disabled = true;

        // Enviar mensaje via WebSocket
        socket.emit('send_message', {
            message: message,
            messageId: messageId
        });

        userInput.focus();
    }

    // Función para limpiar historial
    function clearHistory() {
        if (confirm('¿Estás seguro de que quieres limpiar el historial de conversación?')) {
            socket.emit('clear_history');
        }
    }

    // Escuchar cuando se limpia el historial
    socket.on('history_cleared', () => {
        // Limpiar interfaz
        chatMessages.innerHTML = '';
        welcomeMessageShown = false;
        
        // Mostrar mensaje de bienvenida
        showWelcomeMessage();
    });

    // Escuchar respuestas del bot
    socket.on('bot_typing', (data) => {
        showTypingIndicator(data.messageId);
    });

    socket.on('bot_response', (data) => {
        hideTypingIndicator(data.messageId);
        addMessage(data.reply, false, data.messageId + '-response');
        sendButton.disabled = false;
    });

    // Event listeners
    sendButton.addEventListener('click', sendMessage);

    userInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            sendMessage();
        }
    });

    // Focus automático en el input
    document.addEventListener('DOMContentLoaded', () => {
        userInput.focus();
        
        // Mostrar mensaje de bienvenida inicial si no hay conexión inmediata
        setTimeout(() => {
            if (!welcomeMessageShown && chatMessages.children.length === 0) {
                showWelcomeMessage();
            }
        }, 1000);
    });
}

// Iniciar la aplicación cuando se cargue la página
document.addEventListener('DOMContentLoaded', () => {
    initializeChat();
});