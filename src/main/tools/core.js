'use strict';

const os = require('node:os');
const fs = require('node:fs');

/** Spazio sui dischi: unità C:–Z: su Windows, la radice altrove. */
function disks() {
  const roots = process.platform === 'win32'
    ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`).filter((r) => { try { return fs.existsSync(r); } catch { return false; } })
    : ['/'];
  const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;
  const out = [];
  for (const r of roots) {
    try {
      const st = fs.statfsSync(r);
      const total = st.blocks * st.bsize;
      if (!total) continue;
      out.push({ unità: r, totale: gb(total), libero: gb(st.bavail * st.bsize), usato: `${Math.round((1 - st.bavail / st.blocks) * 100)}%` });
    } catch { /* unità non pronta (es. lettore vuoto) */ }
  }
  return out;
}

function network() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    const v4 = (addrs || []).find((a) => a.family === 'IPv4' && !a.internal);
    if (v4) out.push({ interfaccia: name, ip: v4.address });
  }
  return out;
}

module.exports = {
  id: 'core',
  name: 'Nucleo',
  description: 'Funzioni di base: data, ora e stato del sistema',
  status: 'online',
  tools: [
    {
      definition: {
        name: 'get_datetime',
        description: 'Restituisce data, ora e fuso orario correnti del computer dell\'operatore.',
        input_schema: { type: 'object', properties: {}, additionalProperties: false },
      },
      run: async () => {
        const now = new Date();
        return {
          iso: now.toISOString(),
          locale: now.toLocaleString('it-IT', { dateStyle: 'full', timeStyle: 'medium' }),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
      },
    },
    {
      definition: {
        name: 'get_system_status',
        description:
          'Restituisce informazioni sul computer che ospita Ultron: sistema operativo, CPU, memoria, dischi (spazio libero), rete attiva e tempo di attività. Non include la scheda video.',
        input_schema: { type: 'object', properties: {}, additionalProperties: false },
      },
      run: async () => {
        const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;
        return {
          platform: `${os.type()} ${os.release()} (${os.arch()})`,
          hostname: os.hostname(),
          cpu: `${os.cpus()[0]?.model || 'sconosciuta'} × ${os.cpus().length}`,
          memory: { total: gb(os.totalmem()), free: gb(os.freemem()) },
          disks: disks(),
          network: network(),
          uptimeHours: +(os.uptime() / 3600).toFixed(1),
          loadAverage: os.loadavg().map((n) => +n.toFixed(2)),
        };
      },
    },
  ],
};
