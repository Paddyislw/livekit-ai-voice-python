import 'dotenv/config';
import { SipClient } from 'livekit-server-sdk';
import { ListUpdate } from '@livekit/protocol';

async function main() {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  const trunkId = process.env.OUTBOUND_TRUNK_ID;
  const address = process.env.VOBIZ_SIP_DOMAIN;
  const username = process.env.VOBIZ_USERNAME;
  const password = process.env.VOBIZ_PASSWORD;
  const number = process.env.VOBIZ_OUTBOUND_NUMBER;

  if (!url || !apiKey || !apiSecret) {
    console.error('Error: Missing LiveKit credentials');
    process.exit(1);
  }
  if (!trunkId) {
    console.error('Error: OUTBOUND_TRUNK_ID not found in .env');
    process.exit(1);
  }

  const sipClient = new SipClient(url, apiKey, apiSecret);

  console.log(`Updating SIP Trunk: ${trunkId}`);
  console.log(`  Address: ${address}`);
  console.log(`  Username: ${username}`);
  console.log(`  Numbers: [${number}]`);

  try {
    await sipClient.updateSipOutboundTrunkFields(trunkId, {
      authUsername: username,
      authPassword: password,
      numbers: number ? new ListUpdate({ set: [number] }) : undefined,
    });
    console.log('\nSIP Trunk updated successfully!');
    console.log("The 'max auth retry attempts' error should be resolved now.");
  } catch (e: any) {
    console.error(`\nFailed to update trunk: ${e.message}`);
    process.exit(1);
  }
}

main();
