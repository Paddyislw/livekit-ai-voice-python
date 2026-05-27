import 'dotenv/config';
import { SipClient } from 'livekit-server-sdk';
import { SIPTransport } from '@livekit/protocol';

async function main() {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  const sipAddress = process.env.VOBIZ_SIP_DOMAIN;
  const username = process.env.VOBIZ_USERNAME;
  const password = process.env.VOBIZ_PASSWORD;
  const number = process.env.VOBIZ_OUTBOUND_NUMBER;

  if (!url || !apiKey || !apiSecret) {
    console.error('Error: Missing LiveKit credentials');
    process.exit(1);
  }
  if (!sipAddress || !username || !password) {
    console.error('Error: Missing SIP credentials (VOBIZ_SIP_DOMAIN, VOBIZ_USERNAME, VOBIZ_PASSWORD)');
    process.exit(1);
  }

  const sipClient = new SipClient(url, apiKey, apiSecret);

  console.log(`Creating SIP Trunk for ${sipAddress}...`);

  try {
    const trunk = await sipClient.createSipOutboundTrunk(
      'Vobiz Trunk',
      sipAddress,
      number ? [number] : [],
      {
        transport: SIPTransport.SIP_TRANSPORT_AUTO,
        authUsername: username,
        authPassword: password,
      },
    );

    console.log('\nSIP Trunk Created Successfully!');
    console.log(`Trunk ID: ${trunk.sipTrunkId}`);
    console.log(`Name: ${trunk.name}`);
    console.log(`Numbers: ${trunk.numbers}`);
  } catch (e: any) {
    console.error(`\nError creating trunk: ${e.message}`);
    process.exit(1);
  }
}

main();
