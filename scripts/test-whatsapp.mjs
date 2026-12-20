// Usage: node --env-file=.env.local scripts/test-whatsapp.mjs <template> <lang> [param1] [param2] ...
const TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const VERSION = process.env.WHATSAPP_API_VERSION || "v21.0";
const TO = process.env.WHATSAPP_TEST_TO;

const missing = Object.entries({ TOKEN, PHONE_ID, TO })
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  console.error("Missing env values:", missing.join(", "));
  process.exit(1);
}

const [name = "hello_world", code = "en_US", ...params] = process.argv.slice(2);

const template = { name, language: { code } };
if (params.length) {
  template.components = [
    {
      type: "body",
      parameters: params.map((text) => ({ type: "text", text })),
    },
  ];
}

const res = await fetch(
  `https://graph.facebook.com/${VERSION}/${PHONE_ID}/messages`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: TO,
      type: "template",
      template,
    }),
  },
);

console.log("HTTP", res.status);
console.log(JSON.stringify(await res.json(), null, 2));
