import { WebSocketServer } from 'ws';
import { RTCPeerConnection, RTCIceCandidate } from 'werift';
import express from 'express';
import cors from 'cors';

import http from 'http';

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);

// Servidor WebSocket para o C#
const wss = new WebSocketServer({ server });
let pcConnection: any = null;

// Variável global para manter a conexão WebRTC ativa
let currentPc: RTCPeerConnection | null = null;

wss.on('connection', (ws) => {
    console.log("[VPS] Seu PC (C#) conectou via Tailscale!");
    pcConnection = ws;
    ws.on('message', (data) => console.log("[VPS] Recebido do PC:", data.toString()));
});

// 1. Rota que o seu Backend Express vai chamar para pegar os STUNs
app.get('/api/ice-servers', (req, res) => {
    res.json({
        iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }]
    });
});

// 2. Rota para receber a oferta
app.post('/api/webrtc/offer', async (req, res) => {
    if (currentPc) {
        currentPc.close();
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
        // AQUI ESTÁ A CORREÇÃO:
        let offer = req.body.offer || req.body;
        
        // Se vier como string pura (ex: "v=0...")
        if (typeof offer === 'string') {
            offer = { type: 'offer', sdp: offer };
        } 
        // Se vier como objeto mas sem o 'type' (que é o que o seu Express faz)
        else if (offer.sdp && !offer.type) {
            offer = { type: 'offer', sdp: offer.sdp };
        }

        await currentPc.setRemoteDescription(offer);

        const answer = await currentPc.createAnswer();
        await currentPc.setLocalDescription(answer);

        // Espera o ICE Gathering terminar (para não precisar de Trickle ICE)
        await new Promise<void>((resolve) => {
            if (currentPc!.iceGatheringState === 'complete') {
                resolve();
            } else {
                currentPc!.iceGatheringStateChange.subscribe((state) => {
                    if (state === 'complete') resolve();
                });
            }
        });

        res.json({
            sdp: currentPc.localDescription?.sdp,
            type: currentPc.localDescription?.type
        });
    } catch (error) {
        console.error("[VPS] Erro ao processar oferta:", error);
        res.status(500).send("Erro no WebRTC");
    }
});

// 3. Rota para receber os candidatos ICE do navegador (A que faltava!)
app.post('/api/webrtc/candidate', async (req, res) => {
    if (!currentPc) {
        return res.status(400).json({ error: "Nenhuma conexão ativa" });
    }

    try {
        // O navegador manda o candidato, o werift adiciona à conexão
        const candidate = new RTCIceCandidate(req.body.candidate || req.body);
        await currentPc.addIceCandidate(candidate);
        res.status(200).json({ ok: true });
    } catch (error) {
        console.error("[VPS] Erro ao adicionar candidato:", error);
        res.status(500).json({ error: "Erro ICE" });
    }
});

// Nota: Mudei a porta do log para 3453 para bater com o listen
server.listen(3453, () => console.log("[VPS] WebRTC Gateway rodando na porta 3453"));