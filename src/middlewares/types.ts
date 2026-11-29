export type NameError =
  | 'AuthError'
  | 'ValidationError'
  | 'InternalServerError'
  | 'DatabaseError'
  | 'NotFoundError'
  | 'RateLimitError'
  | 'LimitError';
