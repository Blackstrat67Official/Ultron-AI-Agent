'use strict';

const os = require('node:os');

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
          'Restituisce informazioni sul computer che ospita Ultron: sistema operativo, CPU, memoria e tempo di attività.',
        input_schema: { type: 'object', properties: {}, additionalProperties: false },
      },
      run: async () => {
        const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;
        return {
          platform: `${os.type()} ${os.release()} (${os.arch()})`,
          hostname: os.hostname(),
          cpu: `${os.cpus()[0]?.model || 'sconosciuta'} × ${os.cpus().length}`,
          memory: { total: gb(os.totalmem()), free: gb(os.freemem()) },
          uptimeHours: +(os.uptime() / 3600).toFixed(1),
          loadAverage: os.loadavg().map((n) => +n.toFixed(2)),
        };
      },
    },
  ],
};
