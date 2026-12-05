/**
 * Sends the browser to Authorize.net's hosted payment page. The page has to be
 * opened with a form POST carrying the one-time token.
 */
export function goToHostedPayment(payment: { formUrl: string; token: string }) {
  const form = Object.assign(document.createElement("form"), { method: "POST", action: payment.formUrl });
  form.appendChild(Object.assign(document.createElement("input"), { type: "hidden", name: "token", value: payment.token }));
  document.body.appendChild(form);
  form.submit();
}
