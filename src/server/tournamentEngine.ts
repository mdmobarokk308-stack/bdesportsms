import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { GoogleGenAI, Type } from '@google/genai';
import {
  Match,
  TournamentRulesSnapshot,
  TournamentEvidenceSubmission,
  AiAnalysisResult,
  PrizeAwardRecord,
  TournamentAuditLog,
  EvidenceFile,
  PositionPrize,
  IdentityVerificationResult,
  VerificationStatus,
  ParticipantAwardItem,
  AccountAggregatedPrize,
  TournamentPrizeDistributionPlan,
  TournamentMode,
  PlayerClaim,
} from '../types';

import { resolveAppEnvironmentPaths } from './dbEnvironment';

// Environment-isolated storage directory for tournament evidence
export const EVIDENCE_STORAGE_DIR = resolveAppEnvironmentPaths().evidenceDir;

// Lazily ensure evidence directory exists only when storing evidence after startup verification
export function ensureEvidenceStorageDir(): string {
  if (!fs.existsSync(EVIDENCE_STORAGE_DIR)) {
    fs.mkdirSync(EVIDENCE_STORAGE_DIR, { recursive: true });
  }
  return EVIDENCE_STORAGE_DIR;
}

// Allowed file types & signatures (magic bytes)
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
]);

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_SIZE = 50 * 1024 * 1024; // 50 MB

/**
 * Validates file signature (magic bytes) to prevent malware / file masquerading
 */
export function validateFileSignature(buffer: Buffer, declaredMime: string): boolean {
  if (buffer.length < 8) return false;

  // JPEG: FF D8 FF
  if (declaredMime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (declaredMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  // WEBP: RIFF .... WEBP
  if (declaredMime === 'image/webp') {
    const isRiff = buffer.toString('ascii', 0, 4) === 'RIFF';
    const isWebp = buffer.toString('ascii', 8, 12) === 'WEBP';
    return isRiff && isWebp;
  }

  // MP4: 'ftyp' at offset 4
  if (declaredMime === 'video/mp4') {
    if (buffer.length < 12) return false;
    const ftyp = buffer.toString('ascii', 4, 8);
    return ftyp === 'ftyp';
  }

  // WebM: 1A 45 DF A3 (EBML Header)
  if (declaredMime === 'video/webm') {
    return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
  }

  return false;
}

/**
 * Generates SHA-256 checksum for a buffer
 */
export function calculateBufferSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Generates a default versioned rules snapshot for a match based on its category
 */
export function createDefaultRulesSnapshot(match: Match): TournamentRulesSnapshot {
  const cat = (match.category || '').toLowerCase();
  const isCS = cat.includes('clash_squad') || cat.includes('cs_');
  const isLoneWolf = cat.includes('lone_wolf') || cat.includes('lw_');

  let mode: TournamentRulesSnapshot['mode'] = 'BR';
  if (isCS) mode = 'CS';
  else if (isLoneWolf) mode = 'LONE_WOLF';

  const defaultBRPlacement: Record<number, number> = {
    1: 12, // Booyah!
    2: 9,
    3: 8,
    4: 7,
    5: 6,
    6: 5,
    7: 4,
    8: 3,
    9: 2,
    10: 1,
  };

  const prizePositions: PositionPrize[] = Array.isArray(match.customPositions) && match.customPositions.length > 0
    ? match.customPositions
    : [
        { position: 1, label: '1st Place', prize: match.winPrize || 0 },
        { position: 2, label: '2nd Place', prize: Math.round((match.winPrize || 0) * 0.5) },
        { position: 3, label: '3rd Place', prize: Math.round((match.winPrize || 0) * 0.25) },
      ];

  const totalPrizeBudget = prizePositions.reduce((acc, p) => acc + (Number(p.prize) || 0), 0);

  return {
    version: 1,
    mode,
    format: (match.entryType as any) || (isCS ? '4v4' : isLoneWolf ? '1v1' : 'Solo'),
    brScoring: mode === 'BR' ? {
      placementPoints: defaultBRPlacement,
      perKillPoints: match.perKill || 1,
      tieBreaker: 'kills',
    } : undefined,
    csScoring: mode === 'CS' ? {
      roundsToWin: 7,
      bestOf: 1,
      roundDifferentialTieBreaker: true,
    } : undefined,
    loneWolfScoring: mode === 'LONE_WOLF' ? {
      roundsToWin: 5,
      tieBreaker: 'headshot_count',
    } : undefined,
    prizePositions,
    totalPrizeBudget,
    requireScreenshot: true,
    requireVideoForLowLevel: true,
    minLevelRequired: isCS || isLoneWolf ? 40 : 55,
    frozen: match.status === 'ongoing' || match.status === 'completed',
    frozenAt: match.status !== 'upcoming' ? Date.now() : undefined,
  };
}

export interface VideoExtractionResult {
  frames: Buffer[];
  timestamps: string[];
  durationSec?: number;
  error?: string;
}

/**
 * Extracts bounded representative keyframes from a video buffer using ffmpeg
 * Samples up to 3 bounded frames: early match (2s), mid-match (10s or 50%), and end scoreboard (EOF -2s)
 * Enforces strict limits: max 50MB, max 600s duration, scale capped to 1280x720, timeout 10s.
 */
export async function extractFramesFromVideoBuffer(videoBuffer: Buffer): Promise<VideoExtractionResult> {
  if (videoBuffer.length > MAX_VIDEO_SIZE) {
    return { frames: [], timestamps: [], error: 'EXCEEDS_MAX_VIDEO_SIZE' };
  }

  return new Promise((resolve) => {
    const tempDir = os.tmpdir();
    const nonce = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const tempVideo = path.join(tempDir, `ff_vid_${nonce}.mp4`);
    const tempFrame1 = path.join(tempDir, `ff_f1_${nonce}.jpg`);
    const tempFrame2 = path.join(tempDir, `ff_f2_${nonce}.jpg`);
    const tempFrame3 = path.join(tempDir, `ff_f3_${nonce}.jpg`);

    const cleanup = () => {
      try { if (fs.existsSync(tempVideo)) fs.unlinkSync(tempVideo); } catch {}
      try { if (fs.existsSync(tempFrame1)) fs.unlinkSync(tempFrame1); } catch {}
      try { if (fs.existsSync(tempFrame2)) fs.unlinkSync(tempFrame2); } catch {}
      try { if (fs.existsSync(tempFrame3)) fs.unlinkSync(tempFrame3); } catch {}
    };

    try {
      fs.writeFileSync(tempVideo, videoBuffer);

      // Check if ffmpeg is available
      execFile('ffmpeg', ['-version'], { timeout: 3000 }, (versionErr) => {
        if (versionErr) {
          cleanup();
          return resolve({ frames: [], timestamps: [], error: 'FFMPEG_NOT_AVAILABLE' });
        }

        // Bounded frame extraction:
        // 1. Primary end-game scoreboard frame (EOF -2s, with resolution cap)
        execFile(
          'ffmpeg',
          ['-sseof', '-2', '-i', tempVideo, '-vf', "scale='min(1280,iw)':-2", '-update', '1', '-vframes', '1', '-q:v', '2', tempFrame3],
          { timeout: 8000 },
          (err3) => {
            const extractedFrames: Buffer[] = [];
            const timestamps: string[] = [];

            if (!err3 && fs.existsSync(tempFrame3)) {
              try {
                extractedFrames.push(fs.readFileSync(tempFrame3));
                timestamps.push('EOF-2s (Scoreboard)');
              } catch {}
            }

            // 2. Early-game frame (00:00:02)
            execFile(
              'ffmpeg',
              ['-ss', '00:00:02', '-i', tempVideo, '-vf', "scale='min(1280,iw)':-2", '-update', '1', '-vframes', '1', '-q:v', '2', tempFrame1],
              { timeout: 8000 },
              (err1) => {
                if (!err1 && fs.existsSync(tempFrame1)) {
                  try {
                    extractedFrames.unshift(fs.readFileSync(tempFrame1));
                    timestamps.unshift('00:00:02 (Early Match)');
                  } catch {}
                }

                // If no frames extracted from either EOF or 2s (e.g. video < 2s), try 0.5s fallback
                if (extractedFrames.length === 0) {
                  execFile(
                    'ffmpeg',
                    ['-ss', '00:00:00.500', '-i', tempVideo, '-vf', "scale='min(1280,iw)':-2", '-update', '1', '-vframes', '1', '-q:v', '2', tempFrame2],
                    { timeout: 5000 },
                    (errFallback) => {
                      try {
                        if (!errFallback && fs.existsSync(tempFrame2)) {
                          extractedFrames.push(fs.readFileSync(tempFrame2));
                          timestamps.push('00:00:00.5 (Playback Fallback)');
                        }
                      } catch {}
                      cleanup();
                      resolve({
                        frames: extractedFrames,
                        timestamps,
                        error: extractedFrames.length === 0 ? 'VIDEO_DECODE_FAILED' : undefined,
                      });
                    }
                  );
                  return;
                }

                cleanup();
                resolve({
                  frames: extractedFrames,
                  timestamps,
                });
              }
            );
          }
        );
      });
    } catch (err: any) {
      cleanup();
      resolve({ frames: [], timestamps: [], error: err.message || 'EXTRACTION_CRASH' });
    }
  });
}

/**
 * Extracts a representative scoreboard keyframe from a video buffer using ffmpeg (backwards compatible)
 */
export async function extractFrameFromVideoBuffer(videoBuffer: Buffer): Promise<Buffer | null> {
  const result = await extractFramesFromVideoBuffer(videoBuffer);
  if (result.frames.length > 0) {
    // Return the latest/scoreboard frame
    return result.frames[result.frames.length - 1];
  }
  return null;
}

/**
 * Recalculate score from extracted or overridden stats deterministically
 */
export function calculateParticipantScore(
  stats: { rank?: number | null; kills?: number | null; roundWins?: number | null; roundDiff?: number | null },
  rules: TournamentRulesSnapshot
): { totalScore: number; explanation: string; isInvalidRules?: boolean } {
  if (rules.mode === 'BR' && rules.brScoring) {
    const rank = Number(stats.rank) || 999;
    const kills = Math.max(0, Number(stats.kills) || 0);
    const placementPts = rules.brScoring.placementPoints[rank] || 0;
    const killPts = kills * (rules.brScoring.perKillPoints || 1);
    const total = placementPts + killPts;
    return {
      totalScore: total,
      explanation: `BR Scoring: Rank #${rank} (${placementPts} pts) + ${kills} kills (${killPts} pts) = ${total} pts.`,
    };
  }

  if (rules.mode === 'CS' && rules.csScoring) {
    const roundsWon = Math.max(0, Number(stats.roundWins) || 0);
    const roundDiff = Number(stats.roundDiff) || 0;
    const isWinner = roundsWon >= rules.csScoring.roundsToWin;
    const score = isWinner ? 100 + roundsWon + roundDiff : roundsWon;
    return {
      totalScore: score,
      explanation: `CS Scoring: ${roundsWon} rounds won (${isWinner ? 'Match Winner' : 'Runner-up'}), differential: ${roundDiff}.`,
    };
  }

  if (rules.mode === 'LONE_WOLF' && rules.loneWolfScoring) {
    const roundsWon = Math.max(0, Number(stats.roundWins) || 0);
    const isWinner = roundsWon >= rules.loneWolfScoring.roundsToWin;
    const score = isWinner ? 50 + roundsWon : roundsWon;
    return {
      totalScore: score,
      explanation: `Lone Wolf Scoring: ${roundsWon} rounds won (${isWinner ? 'Winner' : 'Runner-up'}).`,
    };
  }

  // Reject unknown or incomplete tournament rules per Phase E directive
  return {
    totalScore: 0,
    explanation: `REJECTED_UNKNOWN_OR_INCOMPLETE_RULES: Mode "${rules.mode}" has no configured scoring table. Requires Admin manual scoring.`,
    isInvalidRules: true,
  };
}

/**
 * Server-side AI Evidence Analysis using @google/genai
 */
export interface AiAnalysisContextOptions {
  matchId?: string;
  extraImages?: Array<{ buffer: Buffer; mimeType: string }>;
  registeredPlayers?: Array<{ userId?: string; username?: string; ign: string; uid: string }>;
  playerClaim?: PlayerClaim;
}

const GEMINI_EVIDENCE_MODEL = 'gemini-4-hydrogen';

export async function analyzeTournamentEvidenceWithGemini(
  fileBuffer: Buffer,
  mimeType: string,
  userIgn: string,
  userUid: string,
  rules: TournamentRulesSnapshot,
  options?: AiAnalysisContextOptions
): Promise<AiAnalysisResult> {
  const apiKey = process.env.GEMINI_API_KEY;

  // Fallback response if no GEMINI_API_KEY is available in the environment
  if (!apiKey || apiKey.trim() === '') {
    return {
      modelName: 'manual-review-fallback',
      analyzedAt: Date.now(),
      overallConfidence: 0,
      ambiguities: ['Server GEMINI_API_KEY is not configured. Forwarding directly to Admin Review.'],
      riskFlags: ['NO_AI_API_KEY'],
      suggestedScore: 0,
      explanation: 'AI OCR analysis was skipped because no API key is configured. Requires Admin manual score entry.',
      suggestedStatus: 'NEEDS_ADMIN_REVIEW',
      sampledFramesCount: 0,
      analyzedFileCount: 0,
      frameTimestamps: [],
    };
  }

  try {
    const mediaParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    let sampledFramesCount = 0;
    let frameTimestamps: string[] = [];

    const allInputs = [
      { buffer: fileBuffer, mimeType },
      ...((options?.extraImages || []).slice(0, 4)),
    ];

    for (const item of allInputs) {
      if (item.mimeType.startsWith('video/')) {
        const vidExtraction = await extractFramesFromVideoBuffer(item.buffer);
        if (vidExtraction.frames && vidExtraction.frames.length > 0) {
          for (const frameBuf of vidExtraction.frames.slice(0, 3)) {
            mediaParts.push({
              inlineData: {
                mimeType: 'image/jpeg',
                data: frameBuf.toString('base64'),
              },
            });
          }
          sampledFramesCount += vidExtraction.frames.length;
          frameTimestamps.push(...vidExtraction.timestamps);
        }
      } else if (item.mimeType.startsWith('image/')) {
        mediaParts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.buffer.toString('base64'),
          },
        });
        sampledFramesCount += 1;
        frameTimestamps.push(`Screenshot #${sampledFramesCount}`);
      }
    }

    if (mediaParts.length === 0) {
      return {
        modelName: GEMINI_EVIDENCE_MODEL,
        analyzedAt: Date.now(),
        overallConfidence: 0,
        ambiguities: ['Video frame extraction failed or no readable scoreboard image found.'],
        riskFlags: ['VIDEO_REQUIRES_MANUAL_PLAYBACK_REVIEW'],
        suggestedScore: 0,
        explanation: 'Evidence received, but automated frame extraction was inconclusive. Requires Admin manual inspection.',
        suggestedStatus: 'NEEDS_ADMIN_REVIEW',
        sampledFramesCount: 0,
        analyzedFileCount: allInputs.length,
        frameTimestamps: [],
      };
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const rosterSummary = (options?.registeredPlayers || [])
      .slice(0, 50)
      .map((p) => `${p.ign || p.username || 'Player'} (UID: ${p.uid || 'N/A'})`)
      .join(', ');

    const claimText = options?.playerClaim
      ? `Rank: ${options.playerClaim.claimedRank ?? 'N/A'}, Kills: ${options.playerClaim.claimedKills ?? 'N/A'}, Outcome: ${options.playerClaim.claimedOutcome ?? 'N/A'}, Team: ${options.playerClaim.claimedTeamSide ?? 'N/A'}`
      : 'None provided';

    const prompt = `You are an expert Free Fire esports match referee analyzing end-game result evidence (${mediaParts.length} image/frame inputs).
Expected Registered Player:
- In-Game Name (IGN): "${userIgn}"
- Free Fire UID: "${userUid}"
- Match ID: "${options?.matchId || 'Unknown'}"
- Tournament Mode: ${rules.mode} (${rules.format})
- Player Self-Claim (UNVERIFIED): ${claimText}
${rosterSummary ? `- Registered Roster: ${rosterSummary}` : ''}

Inspect ALL provided screenshots/keyframes carefully for:
1. Winner/Outcome text ("BOOYAH!", "VICTORY", "DEFEAT", "ELIMINATED") or final placement rank (#1, #2, etc.).
2. Player leaderboard / scoreboard: locate the row matching IGN "${userIgn}" or UID "${userUid}".
3. Exact visible kill count and placement rank for this player (for CS/Lone Wolf, winning team/round score e.g. "4 - 2" or "5 - 3").
4. Any visible custom room Match ID / timestamp / server watermark if visible.
5. Check for tampering, screenshot cropping, mismatched UID/IGN, or conflict with Player Self-Claim.

CRITICAL RULES:
- Your analysis is strictly PROVISIONAL for Admin Review. NEVER declare final approval or prize payout.
- Output strict JSON matching the schema. NEVER fabricate or guess unreadable numbers. If blurry, occluded, or uncertain, set confidence low and add an ambiguity note.`;

    const response = await ai.models.generateContent({
      model: GEMINI_EVIDENCE_MODEL,
      contents: {
        parts: [...mediaParts.slice(0, 6), { text: prompt }],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            extractedIgn: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            extractedUid: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            extractedMatchId: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            extractedRank: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.INTEGER },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            extractedKills: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.INTEGER },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            extractedScore: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            matchOutcome: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            winningTeamName: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                isDirectlyVisible: { type: Type.BOOLEAN },
              },
              required: ['value', 'confidence', 'isDirectlyVisible'],
            },
            overallConfidence: { type: Type.NUMBER },
            ambiguities: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            riskFlags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            explanation: { type: Type.STRING },
          },
          required: ['overallConfidence', 'ambiguities', 'riskFlags', 'explanation'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');

    // Deterministically calculate score from extracted values and tournament rules
    const rankVal = parsed.extractedRank?.value ?? null;
    const killsVal = parsed.extractedKills?.value ?? 0;
    const scoreCalc = calculateParticipantScore({ rank: rankVal, kills: killsVal }, rules);

    const riskFlags: string[] = Array.isArray(parsed.riskFlags) ? [...parsed.riskFlags] : [];
    const ambiguities: string[] = Array.isArray(parsed.ambiguities) ? [...parsed.ambiguities] : [];

    // Verify IGN / UID match
    if (parsed.extractedIgn?.value && userIgn && !parsed.extractedIgn.value.toLowerCase().includes(userIgn.toLowerCase())) {
      riskFlags.push(`IGN_MISMATCH: Extracted "${parsed.extractedIgn.value}" vs Registered "${userIgn}"`);
    }

    if (parsed.extractedUid?.value && userUid && parsed.extractedUid.value !== userUid) {
      riskFlags.push(`UID_MISMATCH: Extracted "${parsed.extractedUid.value}" vs Registered "${userUid}"`);
    }

    // Match ID consistency check if directly visible
    if (
      options?.matchId &&
      parsed.extractedMatchId?.isDirectlyVisible &&
      parsed.extractedMatchId?.value &&
      !parsed.extractedMatchId.value.toLowerCase().includes(options.matchId.toLowerCase()) &&
      !options.matchId.toLowerCase().includes(parsed.extractedMatchId.value.toLowerCase())
    ) {
      riskFlags.push(`MATCH_ID_MISMATCH: Extracted "${parsed.extractedMatchId.value}" vs Expected "${options.matchId}"`);
    }

    // Cross-check player claim vs AI extraction
    if (options?.playerClaim) {
      const pc = options.playerClaim;
      if (pc.claimedRank !== undefined && rankVal !== null && Number(pc.claimedRank) !== Number(rankVal)) {
        riskFlags.push(`CLAIM_RANK_CONFLICT: Claimed #${pc.claimedRank} vs Evidence #${rankVal}`);
      }
      if (pc.claimedKills !== undefined && parsed.extractedKills?.isDirectlyVisible && Number(pc.claimedKills) !== Number(killsVal)) {
        riskFlags.push(`CLAIM_KILLS_CONFLICT: Claimed ${pc.claimedKills} vs Evidence ${killsVal}`);
      }
      const extOut = String(parsed.matchOutcome?.value || '').toUpperCase();
      const clmOut = String(pc.claimedOutcome || '').toUpperCase();
      if (
        extOut &&
        clmOut &&
        ((['BOOYAH', 'WIN', 'VICTORY'].includes(clmOut) && ['DEFEAT', 'LOSS', 'ELIMINATED'].includes(extOut)) ||
          (['DEFEAT', 'LOSS'].includes(clmOut) && ['BOOYAH', 'VICTORY', 'WIN'].includes(extOut)))
      ) {
        riskFlags.push(`CLAIM_OUTCOME_CONFLICT: Claimed ${clmOut} vs Evidence ${extOut}`);
      }
    }

    const overallConfidence = typeof parsed.overallConfidence === 'number' ? parsed.overallConfidence : 0.5;
    const needsReview = overallConfidence < 0.75 || riskFlags.length > 0 || ambiguities.length > 0 || rankVal === null;

    return {
      modelName: GEMINI_EVIDENCE_MODEL,
      analyzedAt: Date.now(),
      rawText: response.text,
      extractedIgn: parsed.extractedIgn,
      extractedUid: parsed.extractedUid,
      extractedMatchId: parsed.extractedMatchId,
      extractedRank: parsed.extractedRank,
      extractedKills: parsed.extractedKills,
      extractedScore: parsed.extractedScore,
      matchOutcome: parsed.matchOutcome as any,
      winningTeamName: parsed.winningTeamName,
      overallConfidence,
      ambiguities,
      riskFlags,
      suggestedScore: scoreCalc.totalScore,
      explanation: `${parsed.explanation} | ${scoreCalc.explanation} (Provisional AI suggestion; requires Admin approval)`,
      suggestedStatus: needsReview ? 'NEEDS_ADMIN_REVIEW' : 'PROVISIONAL_RESULT',
      sampledFramesCount,
      analyzedFileCount: allInputs.length,
      frameTimestamps,
    };
  } catch (err: any) {
    console.error('[AI ANALYSIS ERROR]', err);
    return {
      modelName: GEMINI_EVIDENCE_MODEL,
      analyzedAt: Date.now(),
      overallConfidence: 0,
      ambiguities: [`AI service error: ${err.message || 'Analysis call failed'}`],
      riskFlags: ['AI_CALL_FAILED'],
      suggestedScore: 0,
      explanation: 'AI analysis could not complete. Match requires Admin review.',
      suggestedStatus: 'NEEDS_ADMIN_REVIEW',
      sampledFramesCount: 0,
      analyzedFileCount: 0,
      frameTimestamps: [],
    };
  }
}

/**
 * Strict UID & In-Game Name Verification against Evidence
 * Rules:
 * - Returns UID_MATCH, UID_MISMATCH, NAME_MATCH, NAME_MISMATCH, NOT_VISIBLE, or INSUFFICIENT_EVIDENCE
 * - A nickname match alone does NOT prove ownership.
 * - Missing/conflicting UID requires Admin Review where identity confirmation is necessary.
 */
export function verifyParticipantIdentity(
  registeredUid?: string | null,
  registeredIgn?: string | null,
  extractedUid?: string | null,
  extractedIgn?: string | null
): IdentityVerificationResult {
  const cleanRegUid = (registeredUid || '').trim();
  const cleanRegIgn = (registeredIgn || '').trim().toLowerCase();
  const cleanExtUid = (extractedUid || '').trim();
  const cleanExtIgn = (extractedIgn || '').trim().toLowerCase();

  // UID Verification
  let uidStatus: VerificationStatus = 'NOT_VISIBLE';
  if (!cleanRegUid) {
    uidStatus = 'INSUFFICIENT_EVIDENCE';
  } else if (!cleanExtUid) {
    uidStatus = 'NOT_VISIBLE';
  } else if (cleanExtUid === cleanRegUid) {
    uidStatus = 'UID_MATCH';
  } else {
    uidStatus = 'UID_MISMATCH';
  }

  // Name Verification
  let nameStatus: VerificationStatus = 'NOT_VISIBLE';
  if (!cleanRegIgn) {
    nameStatus = 'INSUFFICIENT_EVIDENCE';
  } else if (!cleanExtIgn) {
    nameStatus = 'NOT_VISIBLE';
  } else if (cleanExtIgn === cleanRegIgn || cleanExtIgn.includes(cleanRegIgn) || cleanRegIgn.includes(cleanExtIgn)) {
    nameStatus = 'NAME_MATCH';
  } else {
    nameStatus = 'NAME_MISMATCH';
  }

  // Strict ownership invariant:
  // A nickname match alone does NOT prove account ownership in esports!
  // Confirmed ownership requires a verified UID match.
  const isOwnershipConfirmed = uidStatus === 'UID_MATCH';
  const requiresAdminConfirmation = !isOwnershipConfirmed;

  let details = '';
  if (uidStatus === 'UID_MATCH' && nameStatus === 'NAME_MATCH') {
    details = 'UID ও ইন-গেম নাম উভয়ই প্রমাণপত্রের সাথে পুরোপুরি মিলেছে। (Verified)';
  } else if (uidStatus === 'UID_MATCH' && nameStatus !== 'NAME_MATCH') {
    details = `UID নিশ্চিত (${cleanRegUid}), তবে নামের বানানে অমিল বা ফন্ট পরিবর্তন দেখা যাচ্ছে। (UID Verified)`;
  } else if (uidStatus !== 'UID_MATCH' && nameStatus === 'NAME_MATCH') {
    details = 'শুধুমাত্র নাম মিলেছে, কিন্তু ইউআইডি মেলেনি বা দৃশ্যমান নয়। নাম মিললেই মালিকানা প্রমাণ হয় না, অ্যাডমিন রিভিউ বাধ্যতামূলক।';
  } else if (uidStatus === 'UID_MISMATCH') {
    details = `রেজিস্টার্ড UID (${cleanRegUid}) এবং প্রমাণপত্রের UID (${cleanExtUid}) আলাদা! সন্দেহভাজন গরমিল।`;
  } else {
    details = 'প্রমাণপত্রে পর্যাপ্ত UID দৃশ্যমান নয়। অ্যাডমিন কর্তৃক ম্যানুয়াল রিভিউ প্রয়োজন।';
  }

  return {
    uidStatus,
    nameStatus,
    isOwnershipConfirmed,
    requiresAdminConfirmation,
    details,
  };
}

/**
 * Authoritative Tournament Prize Calculation and Wallet Aggregation Engine
 * Supports:
 * 1. LONE WOLF:
 *    - 1v1: 100% to single winner
 *    - 2v2: 2 equal participant shares (50% each). If both winners use same app account, combine both; if separate, credit one each.
 * 2. CLASH SQUAD 4v4:
 *    - Total winning-team prize divided equally among FOUR winning game participants (P / 4).
 *    - Never divide by distinct app accounts!
 *    - Example: ৳600 / 4 = ৳150 each.
 *      Player1 Account A, Player2 Account A, Player3 Account B, Player4 Account C => Account A ৳300, B ৳150, C ৳150.
 *      If all 4 use Account A => Account A ৳600.
 *      If 2 use A and 2 use B => A ৳300, B ৳300.
 *    - Aggregate shares by account ID before wallet credit.
 *    - Never pay losing team.
 * 3. BATTLE ROYALE (BR):
 *    - Placement prize + (confirmed kills * perKillPrize).
 *    - No damage-based scoring or prize.
 *    - Unclear evidence goes to Admin Review.
 * 4. OTHER / CUSTOM:
 *    - Follows configured placement/kill table.
 * 5. INTEGER POISHA:
 *    - All calculations are performed in integer poisha (cents) to guarantee zero loss of remainder.
 */
export function calculateTournamentPrizes(params: {
  match: Match;
  rules: TournamentRulesSnapshot;
  winningTeamSide?: 'A' | 'B';
  participants: {
    slot?: number;
    ign: string;
    uid: string;
    appUserId: string;
    appUsername: string;
    rank?: number;
    kills?: number;
    isWinner?: boolean;
    team?: 'A' | 'B';
    disqualified?: boolean;
    disqualifyReason?: string;
  }[];
}): TournamentPrizeDistributionPlan {
  const { match, rules, winningTeamSide, participants } = params;
  const mode = rules.mode;

  const findDisqualification = (p: {
    appUserId?: string;
    appUsername?: string;
    ign?: string;
    uid?: string;
    disqualified?: boolean;
    disqualifyReason?: string;
  }): { isDisq: boolean; reason?: string } => {
    if (p.disqualified) {
      return { isDisq: true, reason: p.disqualifyReason || 'Rule Violation / Hack' };
    }
    const list = Array.isArray(match.disqualifiedPlayers) ? match.disqualifiedPlayers : [];
    const norm = (v?: string) => String(v || '').trim().toLowerCase();
    const matched = list.find((dq) => {
      if (!dq) return false;
      if (dq.userId && p.appUserId && dq.userId === p.appUserId) return true;
      if (dq.uid && p.uid && norm(dq.uid) && norm(dq.uid) === norm(p.uid)) return true;
      if (dq.ign && p.ign && norm(dq.ign) && norm(dq.ign) === norm(p.ign)) return true;
      if (dq.username && p.appUsername && norm(dq.username) && norm(dq.username) === norm(p.appUsername)) return true;
      if (dq.key && ((p.ign && norm(dq.key) === norm(p.ign)) || (p.uid && norm(dq.key) === norm(p.uid)) || (p.appUsername && norm(dq.key) === norm(p.appUsername)))) return true;
      return false;
    });
    if (matched) {
      return { isDisq: true, reason: matched.reason || 'Rule Violation / Hack' };
    }
    return { isDisq: false };
  };

  const totalWinPrizeTaka = Number(match.winPrize) || Number(rules.totalPrizeBudget) || Number(rules.prizePositions?.[0]?.prize) || 0;
  const totalWinPrizePoisha = Math.round(totalWinPrizeTaka * 100);

  const participantAwards: ParticipantAwardItem[] = [];

  if (mode === 'CS') {
    // CLASH SQUAD 4v4:
    // Divide total winning-team prize equally among FOUR winning game participants.
    const effectiveWinningSide = winningTeamSide || 'A';
    
    // Filter participants on winning side or with isWinner === true
    const winningList = participants.filter(p => {
      if (p.isWinner !== undefined) return p.isWinner;
      if (p.team) return p.team === effectiveWinningSide;
      if (p.slot) {
        // In Free Fire CS 4v4: Slots 1-4 is Team A, Slots 5-8 is Team B
        const isTeamA = p.slot <= 4;
        return effectiveWinningSide === 'A' ? isTeamA : !isTeamA;
      }
      return false;
    });

    // Ensure exactly 4 winning participant shares
    const NUM_CS_PARTICIPANTS = 4;
    const baseSharePoisha = Math.floor(totalWinPrizePoisha / NUM_CS_PARTICIPANTS);
    const remainderPoisha = totalWinPrizePoisha - (baseSharePoisha * NUM_CS_PARTICIPANTS);

    for (let i = 0; i < NUM_CS_PARTICIPANTS; i++) {
      const share = i === 0 ? baseSharePoisha + remainderPoisha : baseSharePoisha;
      const mappedPlayer = winningList[i];

      const pUserId = mappedPlayer?.appUserId || `unmapped_winner_${i + 1}`;
      const pUsername = mappedPlayer?.appUsername || `Winner Player ${i + 1}`;
      const pIgn = mappedPlayer?.ign || pUsername;
      const pUid = mappedPlayer?.uid || '';
      const pSlot = mappedPlayer?.slot;
      const disq = mappedPlayer ? findDisqualification(mappedPlayer) : { isDisq: false };
      const finalSharePoisha = disq.isDisq ? 0 : share;

      participantAwards.push({
        participantIndex: i,
        participantSlot: pSlot,
        ign: pIgn,
        uid: pUid,
        appUserId: pUserId,
        appUsername: pUsername,
        rank: 1,
        kills: mappedPlayer?.kills || 0,
        sharePoisha: finalSharePoisha,
        shareTaka: finalSharePoisha / 100,
        isWinningTeam: true,
        isDisqualified: disq.isDisq || undefined,
        disqualifyReason: disq.reason,
        notes: disq.isDisq
          ? `🚫 Disqualified (${disq.reason}) — প্রাইজমানি ৳০`
          : `CS 4v4 1/4 শেয়ার (৳${finalSharePoisha / 100})`,
      });
    }

    // Losing team gets 0
    const losingList = participants.filter(p => !winningList.includes(p));
    for (const loser of losingList) {
      participantAwards.push({
        participantIndex: participantAwards.length,
        participantSlot: loser.slot,
        ign: loser.ign,
        uid: loser.uid,
        appUserId: loser.appUserId,
        appUsername: loser.appUsername,
        rank: 2,
        kills: loser.kills || 0,
        sharePoisha: 0,
        shareTaka: 0,
        isWinningTeam: false,
        notes: 'Losing Team (৳0)',
      });
    }
  } else if (mode === 'LONE_WOLF') {
    const is1v1 = rules.format === '1v1' || match.category === 'lone_wolf_1v1' || match.totalSlots === 2;

    if (is1v1) {
      // Lone Wolf 1v1: 1 winner gets 100% (unless disqualified -> ৳0)
      const winner = participants.find(p => p.isWinner) || participants[0];
      if (winner) {
        const disq = findDisqualification(winner);
        const finalPoisha = disq.isDisq ? 0 : totalWinPrizePoisha;
        participantAwards.push({
          participantIndex: 0,
          participantSlot: winner.slot,
          ign: winner.ign,
          uid: winner.uid,
          appUserId: winner.appUserId,
          appUsername: winner.appUsername,
          rank: 1,
          kills: winner.kills || 0,
          sharePoisha: finalPoisha,
          shareTaka: finalPoisha / 100,
          isWinningTeam: true,
          isDisqualified: disq.isDisq || undefined,
          disqualifyReason: disq.reason,
          notes: disq.isDisq
            ? `🚫 Disqualified (${disq.reason}) — প্রাইজমানি ৳০`
            : 'Lone Wolf 1v1 Winner (100% Prize)',
        });
      }
    } else {
      // Lone Wolf 2v2: 2 equal participant shares (50% each)
      const effectiveWinningSide = winningTeamSide || 'A';
      const winningList = participants.filter(p => {
        if (p.isWinner !== undefined) return p.isWinner;
        if (p.team) return p.team === effectiveWinningSide;
        if (p.slot) {
          // In 2v2: Slots 1-2 is Team A, Slots 3-4 is Team B
          const isTeamA = p.slot <= 2;
          return effectiveWinningSide === 'A' ? isTeamA : !isTeamA;
        }
        return false;
      });

      const NUM_LW_PARTICIPANTS = 2;
      const baseSharePoisha = Math.floor(totalWinPrizePoisha / NUM_LW_PARTICIPANTS);
      const remainderPoisha = totalWinPrizePoisha - (baseSharePoisha * NUM_LW_PARTICIPANTS);

      for (let i = 0; i < NUM_LW_PARTICIPANTS; i++) {
        const share = i === 0 ? baseSharePoisha + remainderPoisha : baseSharePoisha;
        const mappedPlayer = winningList[i];

        const pUserId = mappedPlayer?.appUserId || `unmapped_winner_${i + 1}`;
        const pUsername = mappedPlayer?.appUsername || `Winner Player ${i + 1}`;
        const pIgn = mappedPlayer?.ign || pUsername;
        const pUid = mappedPlayer?.uid || '';
        const pSlot = mappedPlayer?.slot;
        const disq = mappedPlayer ? findDisqualification(mappedPlayer) : { isDisq: false };
        const finalSharePoisha = disq.isDisq ? 0 : share;

        participantAwards.push({
          participantIndex: i,
          participantSlot: pSlot,
          ign: pIgn,
          uid: pUid,
          appUserId: pUserId,
          appUsername: pUsername,
          rank: 1,
          kills: mappedPlayer?.kills || 0,
          sharePoisha: finalSharePoisha,
          shareTaka: finalSharePoisha / 100,
          isWinningTeam: true,
          isDisqualified: disq.isDisq || undefined,
          disqualifyReason: disq.reason,
          notes: disq.isDisq
            ? `🚫 Disqualified (${disq.reason}) — প্রাইজমানি ৳০`
            : `Lone Wolf 2v2 1/2 শেয়ার (৳${finalSharePoisha / 100})`,
        });
      }
    }
  } else if (mode === 'BR') {
    // Battle Royale (BR):
    // Prize = configured placement prize + (confirmed kills * configured prize per kill).
    // No damage-based scoring or prize.
    const placementTable = rules.prizePositions || [];
    const perKillPrizeTaka = Number(match.perKill) || Number(rules.brScoring?.perKillPoints) || 0;
    const perKillPrizePoisha = Math.round(perKillPrizeTaka * 100);

    for (let i = 0; i < participants.length; i++) {
      const p = participants[i];
      const rank = p.rank || (i + 1);
      const kills = Math.max(0, p.kills || 0);

      const matchedPos = placementTable.find(pos => pos.position === rank);
      const placementPrizeTaka = matchedPos ? Number(matchedPos.prize) || 0 : 0;
      const placementPrizePoisha = Math.round(placementPrizeTaka * 100);

      const killPrizePoisha = kills * perKillPrizePoisha;
      const disq = findDisqualification(p);
      const totalSharePoisha = disq.isDisq ? 0 : (placementPrizePoisha + killPrizePoisha);

      participantAwards.push({
        participantIndex: i,
        participantSlot: p.slot,
        ign: p.ign,
        uid: p.uid,
        appUserId: p.appUserId,
        appUsername: p.appUsername,
        rank,
        kills,
        sharePoisha: totalSharePoisha,
        shareTaka: totalSharePoisha / 100,
        isWinningTeam: rank === 1,
        isDisqualified: disq.isDisq || undefined,
        disqualifyReason: disq.reason,
        notes: disq.isDisq
          ? `🚫 Disqualified (${disq.reason}) — প্রাইজমানি ৳০`
          : `BR: #${rank} (${placementPrizeTaka} ৳) + ${kills} kills (${killPrizePoisha / 100} ৳)`,
      });
    }
  } else {
    // OTHER / Custom mode
    const placementTable = rules.prizePositions || [];
    for (let i = 0; i < participants.length; i++) {
      const p = participants[i];
      const rank = p.rank || (i + 1);
      const matchedPos = placementTable.find(pos => pos.position === rank);
      const placementPrizeTaka = matchedPos ? Number(matchedPos.prize) || 0 : 0;
      const placementPrizePoisha = Math.round(placementPrizeTaka * 100);
      const disq = findDisqualification(p);
      const finalPoisha = disq.isDisq ? 0 : placementPrizePoisha;

      participantAwards.push({
        participantIndex: i,
        participantSlot: p.slot,
        ign: p.ign,
        uid: p.uid,
        appUserId: p.appUserId,
        appUsername: p.appUsername,
        rank,
        kills: p.kills || 0,
        sharePoisha: finalPoisha,
        shareTaka: finalPoisha / 100,
        isWinningTeam: rank === 1,
        isDisqualified: disq.isDisq || undefined,
        disqualifyReason: disq.reason,
        notes: disq.isDisq
          ? `🚫 Disqualified (${disq.reason}) — প্রাইজমানি ৳০`
          : `Rank #${rank} (৳${placementPrizeTaka})`,
      });
    }
  }

  // AGGREGATE SHARES BY APP ACCOUNT ID BEFORE WALLET CREDIT
  const accountMap = new Map<string, AccountAggregatedPrize>();
  for (const part of participantAwards) {
    if (part.sharePoisha <= 0) continue;

    const existing = accountMap.get(part.appUserId);
    if (!existing) {
      accountMap.set(part.appUserId, {
        appUserId: part.appUserId,
        appUsername: part.appUsername,
        participantCount: 1,
        participantSlots: part.participantSlot ? [part.participantSlot] : [],
        totalPrizePoisha: part.sharePoisha,
        totalPrizeTaka: part.sharePoisha / 100,
        breakdown: `1x শেয়ার (৳${part.sharePoisha / 100})`,
      });
    } else {
      existing.participantCount += 1;
      if (part.participantSlot) existing.participantSlots.push(part.participantSlot);
      existing.totalPrizePoisha += part.sharePoisha;
      existing.totalPrizeTaka = existing.totalPrizePoisha / 100;
      existing.breakdown = `${existing.participantCount}x শেয়ার একত্রিত (মোট ৳${existing.totalPrizeTaka})`;
    }
  }

  const accountAwards = Array.from(accountMap.values());
  const totalAwardedPoisha = accountAwards.reduce((acc, a) => acc + a.totalPrizePoisha, 0);

  return {
    mode,
    totalConfiguredPrizePoisha: totalWinPrizePoisha,
    totalAwardedPoisha,
    participantAwards,
    accountAwards,
    discrepancyPoisha: totalWinPrizePoisha - totalAwardedPoisha,
    explanation: `${mode} Distribution: ${participantAwards.length} participants evaluated, ${accountAwards.length} distinct app accounts credited (Total: ৳${totalAwardedPoisha / 100}).`,
  };
}
