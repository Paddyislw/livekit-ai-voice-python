import 'dotenv/config';
import { program } from 'commander';
import { RoomServiceClient, SipClient } from 'livekit-server-sdk';

program
  .requiredOption('--to <phone>', 'The phone number to call (e.g., +91...)')
  .parse();

const opts = program.opts<{ to: string }>();

async function main() {
  const phoneNumber = opts.to.trim();

  if (!phoneNumber.startsWith('+')) {
    console.error("Error: Phone number must start with '+' and country code.");
    process.exit(1);
  }
  if (phoneNumber.length < 8) {
    console.error(`Error: Phone number '${phoneNumber}' looks too short.`);
    process.exit(1);
  }

  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const trunkId = process.env.VOBIZ_SIP_TRUNK_ID;

  if (!url || !apiKey || !apiSecret) {
    console.error('Error: LiveKit credentials missing in .env');
    process.exit(1);
  }
  if (!trunkId) {
    console.error('Error: VOBIZ_SIP_TRUNK_ID missing in .env');
    process.exit(1);
  }

  const roomService = new RoomServiceClient(url, apiKey, apiSecret);
  const sipClient = new SipClient(url, apiKey, apiSecret);

  const roomName = `call-${phoneNumber.replace('+', '')}-${Math.floor(Math.random() * 9000) + 1000}`;
  const metadata = JSON.stringify({ phone_number: phoneNumber });

  console.log(`Initiating call to ${phoneNumber}...`);
  console.log(`Session Room: ${roomName}`);

  try {
    await roomService.createRoom({ name: roomName, metadata, emptyTimeout: 300 });

    const participant = await sipClient.createSipParticipant(
      trunkId,
      phoneNumber,
      roomName,
      { participantIdentity: `sip_${phoneNumber}` },
    );

    console.log('\nCall Initiated Successfully!');
    console.log(`SIP Call ID: ${participant.sipCallId}`);
    console.log('-'.repeat(40));
    console.log('The phone is ringing. Agent will join and speak when answered.');
  } catch (e: any) {
    console.error(`\nError dispatching call: ${e.message}`);
    process.exit(1);
  }
}

main();
