import type { ChannelSelection } from './channel-selection';
import type { Feedback } from './competition-evidence';
import type { WeeklyObservation } from './weekly-competition';

export type LocalCompetitor = {
  name: string;
  url: string;
  location: string;
  area: string;
  sourceChannel: string;
  observedAt: string;
  rating: number | null;
  reviews: number | null;
  relationshipVerified: boolean;
  feedback?: Feedback;
};

export type SourceAttempt = {
  source: string;
  status: 'verified' | 'demand-unverified' | 'no-comparable-offers' | 'relation-unverified' | 'empty' | 'unparsed' |
    'request-failed' | 'invalid-response' | 'budget' | 'unconfigured' | 'cancelled';
  rows: number;
  offers: number;
  httpStatus?: number;
};

export type ChannelSourceResult = {
  channel: string;
  status: 'observed' | 'incomplete' | 'unavailable' | 'budget';
  offers: number;
  verified: number;
  verifiedLocations?: number;
  source?: string;
  attempts?: SourceAttempt[];
  marketOffers?: Pick<WeeklyObservation, 'name' | 'url' | 'price' | 'currency' | 'availability' | 'rating' | 'reviewCount' | 'promotions' | 'contextLabel'>[];
};

export type ChannelReportEvidence = {
  selection: ChannelSelection;
  sources: ChannelSourceResult[];
  locations: LocalCompetitor[];
  reservedUsd: number;
};
