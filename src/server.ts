import { WebSocketServer } from 'ws';
import { RTCPeerConnection, RTCIceCandidate, RTCSessionDescription } from 'werift';
import express from 'express';
import cors from 'cors';
import http from 'http';

const app = express();
app.use(cors());
app.use(express.json());

// Captura erros globais para o servidor NÃO cair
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

    // if (token !== SECRET_TOKEN) {
    //     console.log("[VPS] Tentativa bloqueada: Token inválido!");
    //     ws.close(1008, "Não autorizado");
    //     return;
    // }

    console.log("[VPS] PC (C#) conectado com sucesso!");
    pcConnection = ws;
    ws.on('message', (data) => console.log("[VPS] Recebido do PC:", data.toString()));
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

    currentPc.onDataChannel.subscribe((channel) => {
        channel.onMessage.subscribe((msg) => {
            if (pcConnection && pcConnection.readyState === 1) {
                pcConnection.send(msg);
            }
        });
    });

    try {
        let offer = req.body.offer || req.body;

        // O Express manda como objeto { sdp: "..." }. O werift exige { type: "offer", sdp: "..." }
        if (typeof offer === 'string') {
            offer = { type: 'offer', sdp: offer };
        } else if (offer.sdp && !offer.type) {
            offer = { type: 'offer', sdp: offer.sdp };
        }

        // CORREÇÃO CRÍTICA: O werift às vezes se perde com o SDP gigante do Chrome.
        // Vamos salvar o objeto formatado.
        const sessionDesc = new RTCSessionDescription(offer.type, offer.sdp);

        await currentPc.setRemoteDescription(sessionDesc);
        console.log("[VPS] SDP Remoto aceito.");

        const answer = await currentPc.createAnswer();
        await currentPc.setLocalDescription(answer);

        // Espera o ICE Gathering terminar
        await new Promise<void>((resolve) => {
            if (currentPc!.iceGatheringState === 'complete') resolve();
            else {
                currentPc!.iceGatheringStateChange.subscribe((state) => {
                    if (state === 'complete') resolve();
                });
            }
        });

        console.log("[VPS] SDP Answer pronto.");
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

server.listen(3453, () => console.log("[VPS] WebRTC Gateway rodando na porta 3453"));