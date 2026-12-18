// What the state helpers share. A route never writes a status column itself: it asks the helper
// for the model, which allows the move or throws IllegalMove, answered as 409 with its message.

export class IllegalMove extends Error {
  /** 403 when the move exists but only the owner may make it; 409 otherwise. */
  constructor(
    message: string,
    readonly statusCode: 403 | 409 = 409,
  ) {
    super(message);
    this.name = 'IllegalMove';
  }
}

/** Who asks for a move: the system (jobs and side effects), a member, or the studio's owner. */
export type Mover = 'system' | 'member' | 'owner';
