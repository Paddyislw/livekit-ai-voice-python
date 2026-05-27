import 'dotenv/config';
import { SipClient } from 'livekit-server-sdk';

async function main() {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  if (!url || !apiKey || !apiSecret) {
    console.error('Error: Missing LiveKit credentials in .env');
    process.exit(1);
  }

  const sipClient = new SipClient(url, apiKey, apiSecret);

  console.log('Fetching SIP Trunks...');

  try {
    const outbound = await sipClient.listSipOutboundTrunk();
    console.log(`\nFound ${outbound.length} Outbound SIP Trunks:`);
    for (const t of outbound) {
      console.log(`  ID: ${t.sipTrunkId}`);
      console.log(`  Name: ${t.name}`);
      console.log(`  Numbers: ${t.numbers}`);
      console.log('-'.repeat(20));
    }

    const inbound = await sipClient.listSipInboundTrunk();
    console.log(`\nFound ${inbound.length} Inbound SIP Trunks:`);
    for (const t of inbound) {
      console.log(`  ID: ${t.sipTrunkId}`);
      console.log(`  Name: ${t.name}`);
      console.log(`  Numbers: ${t.numbers}`);
      console.log('-'.repeat(20));
    }
  } catch (e: any) {
    console.error(`Error listing trunks: ${e.message}`);
    process.exit(1);
  }
}

main();
