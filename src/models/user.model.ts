import mongoose, { Document, Schema } from 'mongoose';

export type UserType = {
  // "sub" do Google: identifica a conta para sempre. O e-mail pode mudar e,
  // em contas de empresa, passar para outra pessoa.
  googleSub: string;
  name: string;
  email: string;
  picture: string;
  // sha256 do refresh token atual; o token em si nunca é gravado.
  refreshTokenHash: string;
  // sha256 do refresh token que acabou de ser trocado. Se ele voltar, o token
  // pode ter sido roubado: a sessão é revogada.
  previousRefreshTokenHash: string;
};

export interface UserDocument extends UserType, Document {}

const UserSchema = new Schema({
  googleSub: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  email: { type: String, required: true },
  picture: String,
  refreshTokenHash: String,
  previousRefreshTokenHash: String,
});

export const UserModel = mongoose.model<UserDocument>('User', UserSchema);
