import { NextResponse } from 'next/server';
import { roomService, sipClient } from '@/lib/server-utils';

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const { phoneNumber, prompt, modelProvider, voice, language } = body;

        if (!phoneNumber) {
            return NextResponse.json({ error: "Phone number is required" }, { status: 400 });
        }

        const trunkId = process.env.VOBIZ_SIP_TRUNK_ID;
        if (!trunkId) {
            return NextResponse.json({ error: "SIP Trunk not configured" }, { status: 500 });
        }

        const roomName = `call-${phoneNumber.replace(/\+/g, '')}-${Math.floor(Math.random() * 10000)}`;

        const metadata = JSON.stringify({
            phone_number: phoneNumber,
            user_prompt: prompt || "",
            model_provider: modelProvider || "groq",
            voice_id: voice || "alloy",
            language: language || "en",
        });

        console.log(`Creating room and dialing ${phoneNumber} in room ${roomName}`);

        // Create room with metadata so the auto-dispatched agent knows who to talk to
        await roomService.createRoom({ name: roomName, metadata, emptyTimeout: 300 });

        // Dial the number — this triggers the agent to auto-join the room
        const info = await sipClient.createSipParticipant(
            trunkId,
            phoneNumber,
            roomName,
            {
                participantIdentity: `sip_${phoneNumber}`,
                participantName: "Customer",
            }
        );

        return NextResponse.json({
            success: true,
            roomName,
            dispatchId: info.sipCallId
        });

    } catch (error: any) {
        console.error("Error dispatching call:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
}
