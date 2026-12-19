import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { Chess } from 'chess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const rooms = new Map();
const port = Number(process.env.PORT || 4173);

app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.get('/', (_request, response) => {
    response.sendFile(path.join(__dirname, 'index.html'));
});

function coordsToSquare(row, col) {
    return `${String.fromCharCode(97 + col)}${8 - row}`;
}

function squareToCoords(square) {
    return { row: 8 - Number(square[1]), col: square.charCodeAt(0) - 97 };
}

function getRoom(code) {
    if (!rooms.has(code)) {
        rooms.set(code, {
            code,
            chess: new Chess(),
            white: null,
            black: null,
            spectators: new Set(),
            moves: []
        });
    }
    return rooms.get(code);
}

function publicState(room) {
    return {
        code: room.code,
        turn: room.chess.turn(),
        gameOver: room.chess.isGameOver(),
        players: {
            white: Boolean(room.white),
            black: Boolean(room.black)
        },
        spectatorCount: room.spectators.size
    };
}

function broadcast(room, message) {
    const payload = JSON.stringify(message);
    for (const client of room.spectators) {
        if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
    for (const player of [room.white, room.black]) {
        if (player && player.readyState === WebSocket.OPEN) player.send(payload);
    }
}

function leaveRoom(ws) {
    const room = rooms.get(ws.room);
    if (!room) return;
    if (room.white === ws) room.white = null;
    if (room.black === ws) room.black = null;
    room.spectators.delete(ws);
    broadcast(room, { type: 'state', state: publicState(room) });
}

wss.on('connection', (ws) => {
    ws.room = null;
    ws.role = 'spectator';

    ws.on('message', (raw) => {
        let message;
        try {
            message = JSON.parse(raw.toString());
        } catch {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid message' }));
            return;
        }

        if (message.type === 'join') {
            const code = String(message.room || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
            if (!code) {
                ws.send(JSON.stringify({ type: 'error', message: 'Invalid room code' }));
                return;
            }

            if (ws.room) leaveRoom(ws);
            const room = getRoom(code);
            ws.room = code;

            if (!room.white) {
                room.white = ws;
                ws.role = 'w';
            } else if (!room.black) {
                room.black = ws;
                ws.role = 'b';
            } else {
                room.spectators.add(ws);
                ws.role = 'spectator';
            }

            ws.send(JSON.stringify({
                type: 'joined',
                role: ws.role,
                moves: room.moves,
                state: publicState(room)
            }));
            broadcast(room, { type: 'state', state: publicState(room) });
            return;
        }

        if (!ws.room) return;
        const room = rooms.get(ws.room);
        if (!room) return;

        if (message.type === 'move') {
            if ((room.chess.turn() === 'w' && ws.role !== 'w') ||
                (room.chess.turn() === 'b' && ws.role !== 'b')) {
                ws.send(JSON.stringify({ type: 'error', message: 'Not your turn or role' }));
                return;
            }

            const from = coordsToSquare(message.from.row, message.from.col);
            const to = coordsToSquare(message.to.row, message.to.col);
            let move;
            try {
                move = room.chess.move({ from, to, promotion: 'q' });
            } catch {
                ws.send(JSON.stringify({ type: 'error', message: 'Illegal move' }));
                return;
            }

            if (!move) {
                ws.send(JSON.stringify({ type: 'error', message: 'Illegal move' }));
                return;
            }

            const remoteMove = {
                from: squareToCoords(move.from),
                to: squareToCoords(move.to),
                promotion: move.promotion || null,
                san: move.san
            };
            room.moves.push(remoteMove);
            broadcast(room, { type: 'move', move: remoteMove, state: publicState(room) });
            return;
        }

        if (message.type === 'reset') {
            if (ws.role !== 'w' && ws.role !== 'b') {
                ws.send(JSON.stringify({ type: 'error', message: 'Only players can reset the arena' }));
                return;
            }
            room.chess.reset();
            room.moves = [];
            broadcast(room, { type: 'reset', state: publicState(room) });
        }
    });

    ws.on('close', () => leaveRoom(ws));
    ws.on('error', () => leaveRoom(ws));
});

server.listen(port, '0.0.0.0', () => {
    console.log(`OmniSphere Chess Arena listening on port ${port}`);
});
