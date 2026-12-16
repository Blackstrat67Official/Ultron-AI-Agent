'use strict';

// Modulo posta: ancora da costruire.
// Idea: collegare un account via IMAP/SMTP (o Gmail API / Microsoft Graph) e
// aggiungere qui tool come `list_unread_emails`, `read_email`, `draft_reply`.
// L'invio vero dovrà sempre chiedere conferma all'operatore dall'interfaccia.

module.exports = {
  id: 'mail',
  name: 'Comunicazioni',
  description: 'Controllo e gestione della posta elettronica',
  status: 'planned',
  tools: [],
};
