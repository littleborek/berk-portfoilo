// The chatbot directs visitors to the contact form or a listed email address.
export function onRequest() {
  return Response.json({ error: 'relay_retired', contact: '/#contact' }, {
    status: 410,
    headers: { 'Cache-Control': 'no-store' }
  });
}
