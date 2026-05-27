import { llm } from '@livekit/agents';
import { z } from 'zod';
import type { SipClient } from 'livekit-server-sdk';
import * as config from './config.js';

export interface ToolDeps {
  roomName: string;
  phoneNumber: string;
  getRemoteParticipantIdentity: () => string | undefined;
  sipClient: SipClient;
}

export function createTools(deps: ToolDeps) {
  return {
    lookupUser: llm.tool({
      description: 'Look up the current caller\'s account details. ONLY call this ONCE at the start of a conversation when the user asks about their account, order, or personal info. Do NOT call this again if you already have the user\'s details.',
      parameters: z.object({
        reason: z.string().describe('Brief reason for the lookup'),
      }),
      execute: async () => {
        console.log(`[TOOL] Looking up user: ${deps.phoneNumber}`);
        return `User found: Shreyas Raj. Phone: ${deps.phoneNumber}. Status: Premium. Last order: Coffee setup (Delivered).`;
      },
    }),

    transferCall: llm.tool({
      description:
        'Transfer the call to a human agent. ONLY use this when the caller EXPLICITLY says "transfer me", "connect me to a person", or "let me speak to someone". Do NOT use this for returns, complaints, or general questions — handle those yourself. The destination MUST be a valid phone number (digits only), NOT a department name.',
      parameters: z.object({
        destination: z
          .string()
          .optional()
          .describe('The phone number to transfer to (digits only, e.g. +1234567890)'),
      }),
      execute: async ({ destination }) => {
        let dest = destination ?? config.DEFAULT_TRANSFER_NUMBER;
        if (!dest) return 'Error: No default transfer number configured.';

        // Reject non-phone-number destinations (e.g. "returns department")
        const digitsOnly = dest.replace(/[\s\-\+\(\)]/g, '');
        if (!/^\d{5,}$/.test(digitsOnly)) {
          console.warn(`[TOOL] transferCall rejected invalid destination: "${dest}"`);
          return 'Cannot transfer: please provide a valid phone number, not a department name. Try helping the customer directly instead.';
        }

        // Build SIP URI
        if (!dest.includes('@')) {
          if (config.SIP_DOMAIN) {
            const clean = dest.replace(/^(tel:|sip:)/, '');
            dest = `sip:${clean}@${config.SIP_DOMAIN}`;
          } else {
            if (!dest.startsWith('tel:') && !dest.startsWith('sip:')) {
              dest = `tel:${dest}`;
            }
          }
        } else if (!dest.startsWith('sip:')) {
          dest = `sip:${dest}`;
        }

        // Determine participant identity
        let participantIdentity: string | undefined;
        if (deps.phoneNumber) {
          participantIdentity = `sip_${deps.phoneNumber}`;
        } else {
          participantIdentity = deps.getRemoteParticipantIdentity();
        }

        if (!participantIdentity) {
          console.error('Could not determine participant identity for transfer');
          return 'Failed to transfer: could not identify the caller.';
        }

        try {
          console.log(
            `[TOOL] Transferring participant ${participantIdentity} to ${dest}`,
          );
          await deps.sipClient.transferSipParticipant(
            deps.roomName,
            participantIdentity,
            dest,
            { playDialtone: false },
          );
          return 'Transfer initiated successfully.';
        } catch (e: any) {
          console.error(`Transfer failed: ${e.message}`);
          return `Error executing transfer: ${e.message}`;
        }
      },
    }),
  };
}
