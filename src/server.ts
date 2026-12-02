import { WebSocketServer } from 'ws';
import { RTCPeerConnection } from 'werift';
import express from 'express';
import cors from 'cors';

const app = express();
app.use(cors());
app.use(express.json());

const wss = new WebSocketServer({ port: 8082 });
let pcConnection: any = null;

wss.on('connection', (ws) => {
    console.log("[VPS] Seu PC (C#) conectou via Tailscale!");
    pcConnection = ws;

    ws.on('message', (data) => console.log("[VPS] Recebido do PC:", data.toString()));
});

app.post('/api/webrtc/offer', async (req, res) => {
    const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }]
    });

    pc.onDataChannel.subscribe((channel) => {
        channel.onMessage.subscribe((msg) => {
            if (pcConnection && pcConnection.readyState === 1) {
                pcConnection.send(msg);
            }
        });
    });

    try {
        const offer = req.body.offer || req.body;
        await pc.setRemoteDescription(offer);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        res.json({
            sdp: pc.localDescription?.sdp,
            type: pc.localDescription?.type
        });
    } catch (error) {
        console.error("[VPS] Erro ao processar oferta:", error);
        res.status(500).send("Erro no WebRTC");
    }
});

app.listen(3453, () => console.log("[VPS] WebRTC Gateway rodando na porta 8081"));