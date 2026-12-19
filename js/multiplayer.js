/**
 * @fileoverview Open arena room client for the OmniSphere Chess Arena.
 */

(function () {
    let socket = null;
    let room = null;
    let role = null;
    let originalMakeMove = window.makeMove;
    let originalHandleBoardClick = window.handleBoardClick;
    let originalResetGame = window.resetGame;
    let originalUndoLastMove = window.undoLastMove;

    const roomInput = document.getElementById('arena-room');
    const joinButton = document.getElementById('arena-join');
    const statusElement = document.getElementById('arena-status');

    function setStatus(message) {
        if (statusElement) statusElement.textContent = message;
    }

    function normalizeRoomCode(value) {
        return value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
    }

    function roleLabel(currentRole) {
        if (currentRole === 'w') return 'White player';
        if (currentRole === 'b') return 'Black player';
        return 'Spectator';
    }

    function syncStatus(state) {
        const playerCount = state.players.white && state.players.black ? '2 players' : 'waiting for opponent';
        setStatus(`${room} - ${roleLabel(role)} - ${playerCount}`);
    }

    function replayMoves(moves) {
        originalResetGame();
        for (const move of moves) {
            originalMakeMove(move.from.row, move.from.col, move.to.row, move.to.col);
        }
    }

    function applyMove(move) {
        originalMakeMove(move.from.row, move.from.col, move.to.row, move.to.col);
    }

    function disconnect() {
        if (socket) socket.close();
        socket = null;
        room = null;
        role = null;
        window.makeMove = originalMakeMove;
        window.handleBoardClick = originalHandleBoardClick;
        window.resetGame = originalResetGame;
        window.undoLastMove = originalUndoLastMove;
        setStatus('Offline - local game');
    }

    function joinRoom() {
        const code = normalizeRoomCode(roomInput.value);
        if (!code) {
            setStatus('Enter a room code');
            roomInput.focus();
            return;
        }

        if (socket) socket.close();

        room = code;
        roomInput.value = code;
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(`${protocol}//${location.host}`);
        setStatus(`Joining ${code}...`);

        socket.addEventListener('open', () => {
            socket.send(JSON.stringify({ type: 'join', room, name: 'Arena player' }));
        });

        socket.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);

            if (message.type === 'joined') {
                role = message.role;
                replayMoves(message.moves);
                syncStatus(message.state);

                window.makeMove = function (startRow, startCol, endRow, endCol) {
                    if (role !== 'w' && role !== 'b') {
                        setStatus(`${room} - Spectator - moves are view-only`);
                        return;
                    }
                    if ((role === 'w' && window.currentPlayer !== 'w') ||
                        (role === 'b' && window.currentPlayer !== 'b')) {
                        setStatus(`${room} - ${roleLabel(role)} - waiting for opponent`);
                        return;
                    }
                    socket.send(JSON.stringify({
                        type: 'move',
                        from: { row: startRow, col: startCol },
                        to: { row: endRow, col: endCol }
                    }));
                };

                window.handleBoardClick = function (row, col) {
                    if (role !== 'w' && role !== 'b') {
                        setStatus(`${room} - Spectator - moves are view-only`);
                        return;
                    }
                    originalHandleBoardClick(row, col);
                };

                window.resetGame = function () {
                    if (role === 'w' || role === 'b') {
                        socket.send(JSON.stringify({ type: 'reset' }));
                    }
                };

                window.undoLastMove = function () {
                    setStatus(`${room} - ${roleLabel(role)} - undo is controlled by the arena server`);
                };
            }

            if (message.type === 'move') {
                applyMove(message.move);
                syncStatus(message.state);
            }

            if (message.type === 'reset') {
                replayMoves([]);
                syncStatus(message.state);
            }

            if (message.type === 'state') {
                syncStatus(message.state);
            }

            if (message.type === 'error') {
                setStatus(`${room} - ${message.message}`);
            }
        });

        socket.addEventListener('close', () => {
            if (room) disconnect();
        });

        socket.addEventListener('error', () => {
            setStatus('Arena connection error');
        });
    }

    if (joinButton) joinButton.addEventListener('click', joinRoom);
    if (roomInput) {
        roomInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') joinRoom();
        });

        const params = new URLSearchParams(location.search);
        const sharedRoom = normalizeRoomCode(params.get('room') || '');
        if (sharedRoom) {
            roomInput.value = sharedRoom;
            joinRoom();
        }
    }
})();
