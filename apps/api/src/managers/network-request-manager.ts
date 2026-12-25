import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import type { NetworkDecision, NetworkRequest } from '../entities/network-request.ts';
import * as networkRequestRepository from '../repositories/network-request-repository.ts';

// The one way other managers reach host requests, so the table has a single owner.
export const recordRefusal = ({
  db,
  runId,
  ticketId,
  host,
}: {
  db: Knex;
  runId: number;
  ticketId: number;
  host: string;
}): Promise<NetworkRequest | null> =>
  withTransaction({
    db,
    callback: async (trx) => {
      await networkRequestRepository.lockRunAsks({ db: trx, runId });

      return networkRequestRepository.createOneUnderCap({ db: trx, runId, ticketId, host });
    },
  });

// Null means the request was already decided or does not exist.
export const decideOne = ({
  db,
  id,
  status,
  decidedBy,
}: {
  db: Knex;
  id: number;
  status: NetworkDecision;
  decidedBy: string;
}): Promise<NetworkRequest | null> =>
  networkRequestRepository.updateOnePending({ db, id, status, decidedBy });

export const findOne = ({ db, id }: { db: Knex; id: number }): Promise<NetworkRequest | null> =>
  networkRequestRepository.findOne({ db, id });

export const findAllowedHostsByTicket = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<string[]> => networkRequestRepository.findAllowedHostsByTicket({ db, ticketId });
