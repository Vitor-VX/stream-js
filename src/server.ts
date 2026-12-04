import { WebSocketServer } from 'ws';
import { RTCPeerConnection, RTCIceCandidate, RTCSessionDescription } from 'werift';
import express from 'express';
import cors from 'cors';
import http from 'http';

const app = express();
app.use(cors());
app.use(express.json());

process.on('uncaughtException', (err) => console.error('[VPS] Erro Crítico:', err));
process.on('unhandledRejection', (err) => console.error('[VPS] Promise Rejeitada:', err));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const SECRET_TOKEN = "LudoraGames_Seu_PC_2024_Segredo_Absoluto";
let pcConnection: any = null;
let currentPc: RTCPeerConnection | null = null;

wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '', `http://${req.headers.host}`);
    const token = url.searchParams.get('token');

    // Descomente para produção
    // if (token !== SECRET_TOKEN) {
    //     console.log("[VPS] Tentativa bloqueada: Token inválido!");
    //     ws.close(1008, "Não autorizado");
    //     return;
    // }

    console.log("[VPS] PC (C#) conectado com sucesso!");
    pcConnection = ws;
    
    ws.on('message', (data) => {
        // O C# pode enviar ACKs no futuro, mas por enquanto apenas logamos
        console.log("[VPS] Recebido do PC:", data.toString());
    });
    
    ws.on('close', () => {
        console.log("[VPS] PC (C#) desconectado.");
        pcConnection = null;
    });
});

app.get('/api/ice-servers', (req, res) => {
    res.json({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
});

app.post('/api/webrtc/offer', async (req, res) => {
    console.log("[VPS] Recebida nova oferta do navegador...");

    if (currentPc) {
        currentPc.close();
        currentPc = null;
    }

    currentPc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }]
    });

    // NOVA LÓGICA: Recebendo o pacote binário via DataChannel
    currentPc.onDataChannel.subscribe((channel) => {
        console.log(`[VPS] DataChannel aberto: ${channel.label}`);
        
        // Correção do TypeScript: aceita string ou Buffer
        channel.onMessage.subscribe((msg: string | Buffer) => {
            if (pcConnection && pcConnection.readyState === 1) {
                // Converte para Buffer se por acaso vier como string (não deve acontecer, mas segurança)
                const bufferMsg = Buffer.isBuffer(msg) ? msg : Buffer.from(msg);
                // Repassa o binário puro para o C#
                pcConnection.send(bufferMsg, { binary: true });
            }
        });
    });

    try {
        let offer = req.body.offer || req.body;
        if (typeof offer === 'string') offer = { type: 'offer', sdp: offer };
        if (offer.sdp && !offer.type) offer = { type: 'offer', sdp: offer.sdp };

        const audioCount = (offer.sdp.match(/^m=audio/gm) || []).length;
        const videoCount = (offer.sdp.match(/^m=video/gm) || []).length;

        for (let i = 0; i < audioCount; i++) currentPc.addTransceiver('audio', { direction: 'recvonly' });
        for (let i = 0; i < videoCount; i++) currentPc.addTransceiver('video', { direction: 'recvonly' });

        await currentPc.setRemoteDescription(offer);
        const answer = await currentPc.createAnswer();
        await currentPc.setLocalDescription(answer);

        console.log("[VPS] SDP Answer gerado com sucesso.");
        res.json({
            sdp: currentPc.localDescription?.sdp,
            type: currentPc.localDescription?.type
        });
    } catch (error: any) {
        console.error("[VPS] ERRO NO WEBRTC:", error.message || error);
        res.status(500).json({ error: error.message || "Erro no WebRTC" });
    }
});

app.post('/api/webrtc/candidate', async (req, res) => {
    if (!currentPc) return res.status(400).json({ error: "Nenhuma conexão ativa" });

    try {
        const candidate = new RTCIceCandidate(req.body.candidate || req.body);
        await currentPc.addIceCandidate(candidate);
        res.status(200).json({ ok: true });
    } catch (error) {
        res.status(500).json({ error: "Erro ICE" });
    }
});

server.listen(3453, '0.0.0.0', () => {
    console.log("[VPS] WebRTC Gateway (HTTP + WS) rodando na porta 3453");
});