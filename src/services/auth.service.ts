import { createHash } from 'node:crypto';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { Model } from 'mongoose';
import { environment, getErrorMongo, TokenConfig } from '../config';
import { AppError } from '../middlewares';
import { UserDocument } from '../models';
import { ERROR_MESSAGES } from '../utils';

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

class AuthService {
  private readonly googleClient: OAuth2Client;

  constructor(
    private readonly clientId: string,
    private readonly userModel: Model<UserDocument>,
  ) {
    this.googleClient = new OAuth2Client(this.clientId);
  }

  async login(googleToken: string) {
    const dataUser = await this.validateGoogleToken(googleToken);
    // O upsert não roda os validators do model: sem esta checagem, o usuário
    // seria gravado sem sub, e-mail ou nome.
    if (
      !dataUser?.sub ||
      !dataUser?.email ||
      !dataUser?.name ||
      dataUser.email_verified === false
    ) {
      throw new AppError(401, ERROR_MESSAGES.INVALID_ACCESS, {
        name: 'AuthError',
      });
    }

    const userCreated = await this.saveOrCreateUser(dataUser);
    const payloadToken = { id: userCreated?.id?.toString() };

    const { token, refreshToken } =
      this.generateTokenAndRefreshToken(payloadToken);

    await this.saveRefreshToken(userCreated.id, refreshToken);

    return { token, refreshToken };
  }

  async refresh(prevRefreshToken: string) {
    const user = await this.userModel.findOne({
      refreshTokenHash: hashToken(prevRefreshToken),
    });
    if (!user) {
      throw new AppError(401, ERROR_MESSAGES.INVALID_REFRESH_TOKEN, {
        name: 'AuthError',
      });
    }

    try {
      const tokenConfig = new TokenConfig();
      const decoded = tokenConfig.verifyToken(
        prevRefreshToken,
        environment.jwtRefreshSecretKey,
      );

      if (decoded?.id !== user?.id?.toString()) {
        throw new AppError(401, ERROR_MESSAGES.INVALID_REFRESH_TOKEN, {
          name: 'AuthError',
        });
      }
      const { token, refreshToken } = this.generateTokenAndRefreshToken({
        id: user?.id,
      });
      await this.saveRefreshToken(user.id, refreshToken);

      return { token, refreshToken };
    } catch {
      await this.saveRefreshToken(user.id, null);
      throw new AppError(401, ERROR_MESSAGES.INVALID_REFRESH_TOKEN, {
        name: 'AuthError',
      });
    }
  }

  async logout(userId: string) {
    await this.saveRefreshToken(userId, null);
  }

  private generateTokenAndRefreshToken<T extends object>(payloadToken: T) {
    const tokenConfig = new TokenConfig();
    const token = tokenConfig.generateToken(
      payloadToken,
      environment.jwtSecretKey,
      // Curto de propósito: a API não revoga o token de acesso, então ele vale
      // até vencer mesmo depois do logout. O app renova sozinho no 403.
      '15m',
    );
    const refreshToken = tokenConfig.generateToken(
      payloadToken,
      environment.jwtRefreshSecretKey,
      '15d',
    );
    return { token, refreshToken };
  }

  // Grava só o hash do refresh token (null revoga a sessão) e apaga o campo
  // refreshToken, em texto puro, que as versões antigas gravavam.
  private async saveRefreshToken(userId: string, refreshToken: string | null) {
    try {
      await this.userModel.updateOne(
        { _id: userId },
        {
          $set: {
            refreshTokenHash: refreshToken ? hashToken(refreshToken) : '',
          },
          $unset: { refreshToken: 1 },
        },
        // Sem strict: false, o Mongoose descarta o $unset de um campo que não
        // está mais no schema.
        { strict: false },
      );
    } catch (error) {
      getErrorMongo(error, 'Erro ao salvar token de atualização.');
    }
  }

  private async saveOrCreateUser(user: TokenPayload | undefined) {
    try {
      // Pelo sub, não pelo e-mail: quem troca o e-mail da conta continua o
      // mesmo usuário, e um e-mail reaproveitado não herda a conta de ninguém.
      const userCreated = await this.userModel.findOneAndUpdate(
        { googleSub: user?.sub },
        {
          $set: {
            email: user?.email,
            name: user?.name,
            picture: user?.picture,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );

      return userCreated;
    } catch (error) {
      getErrorMongo(error, ERROR_MESSAGES.SAVE_CREATE);
    }
  }

  private async validateGoogleToken(idToken: string) {
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: this.clientId,
      });

      return ticket.getPayload();
    } catch {
      throw new AppError(401, ERROR_MESSAGES.INVALID_ACCESS, {
        name: 'AuthError',
      });
    }
  }
}

export default AuthService;
