export interface SyntheticStreamHandle {
    stream: MediaStream;
    stop: () => void;
}

declare global {
    interface HTMLCanvasElement {
        captureStream(frameRate?: number): MediaStream;
    }
}

/**
 * Creates an animated canvas stream that acts as a placeholder screen share for
 * the host device. The stream is ready immediately and can be added as a video
 * track to a RTCPeerConnection before the offer/answer exchange.
 */
export function createSyntheticStream(deviceName: string): SyntheticStreamHandle {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d')!;

    let running = true;
    let rafId = 0;

    function drawFrame() {
        const now = new Date();
        const w = 1280;
        const h = 720;
        const cx = w / 2;

        // Background gradient
        const bg = ctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(1, '#0d3d35');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Subtle grid
        ctx.strokeStyle = 'rgba(255,255,255,0.025)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= w; x += 80) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
        }
        for (let y = 0; y <= h; y += 80) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }

        // Center card background
        const panelW = 480;
        const panelH = 260;
        const panelX = cx - panelW / 2;
        const panelY = 210;
        ctx.fillStyle = 'rgba(255,255,255,0.035)';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.strokeStyle = 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        ctx.strokeRect(panelX, panelY, panelW, panelH);

        // Heading
        ctx.fillStyle = '#ccfbf1';
        ctx.font = 'bold 48px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText('RelayDesk', cx, 275);

        // "Connected to" label
        ctx.fillStyle = '#64748b';
        ctx.font = '20px system-ui, sans-serif';
        ctx.fillText('Connected to', cx, 315);

        // Device name
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 26px system-ui, sans-serif';
        const maxWidth = panelW - 40;
        ctx.fillText(deviceName, cx, 352, maxWidth);

        // Horizontal divider
        ctx.strokeStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(cx - 180, 372);
        ctx.lineTo(cx + 180, 372);
        ctx.stroke();

        // Clock
        ctx.fillStyle = '#334155';
        ctx.font = '18px system-ui, sans-serif';
        ctx.fillText(now.toLocaleTimeString(), cx, 400);

        // Live pulse indicator
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 550);
        const dotX = cx - 88;
        const dotY = 431;

        ctx.fillStyle = `rgba(16,185,129,${0.12 * pulse})`;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(16,185,129,${0.7 + 0.3 * pulse})`;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#6ee7b7';
        ctx.font = '15px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Live session active', dotX + 16, 437);
        ctx.textAlign = 'center';

        // Bottom status bar
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(0, h - 36, w, 36);
        ctx.fillStyle = '#1e293b';
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('RelayDesk  ·  Secure remote session  ·  Phase 4 preview', 20, h - 13);
        ctx.textAlign = 'right';
        ctx.fillText(now.toLocaleDateString(), w - 20, h - 13);
        ctx.textAlign = 'center';
    }

    function loop() {
        if (!running) return;
        drawFrame();
        rafId = requestAnimationFrame(loop);
    }
    rafId = requestAnimationFrame(loop);

    const stream = canvas.captureStream(30);

    return {
        stream,
        stop() {
            running = false;
            cancelAnimationFrame(rafId);
            stream.getTracks().forEach((track) => track.stop());
        }
    };
}
