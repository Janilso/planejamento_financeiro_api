import { createHash, randomUUID } from 'node:crypto';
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
    const prevHash = hashToken(prevRefreshToken);
    const user = await this.userModel.findOne({
      $or: [
        { refreshTokenHash: prevHash },
        { previousRefreshTokenHash: prevHash },
      ],
    });
    if (!user) throw this.invalidRefreshToken();

    if (!this.isRefreshTokenOf(prevRefreshToken, user.id)) {
      await this.saveRefreshToken(user.id, null);
      throw this.invalidRefreshToken();
    }

    const { token, refreshToken } = this.generateTokenAndRefreshToken({
      id: user.id,
    });
    // A troca só acontece se o hash atual ainda for o apresentado. Se não for,
    // o token já foi trocado e voltou (o "anterior" que o findOne achou, ou o
    // perdedor de duas renovações simultâneas): pode ter sido roubado e usado
    // antes do dono. Revoga a sessão inteira; só um novo login entra de novo.
    const rotated = await this.rotateRefreshToken(
      user.id,
      prevHash,
      refreshToken,
    );
    if (!rotated) {
      await this.saveRefreshToken(user.id, null);
      throw this.invalidRefreshToken();
    }

    return { token, refreshToken };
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
    // O jti torna cada refresh token único. Sem ele, dois tokens do mesmo
    // usuário no mesmo segundo sairiam iguais, e a troca não teria como
    // distinguir o token novo do anterior.
    const refreshToken = tokenConfig.generateToken(
      { ...payloadToken, jti: randomUUID() },
      environment.jwtRefreshSecretKey,
      '15d',
    );
    return { token, refreshToken };
  }

  private invalidRefreshToken() {
    return new AppError(401, ERROR_MESSAGES.INVALID_REFRESH_TOKEN, {
      name: 'AuthError',
    });
  }

  // O refresh token tem assinatura e validade corretas e é do usuário?
  private isRefreshTokenOf(refreshToken: string, userId: string) {
    try {
      const decoded = new TokenConfig().verifyToken(
        refreshToken,
        environment.jwtRefreshSecretKey,
      );
      return decoded?.id === userId;
    } catch {
      return false;
    }
  }

  // Troca o hash atual pelo do token novo e guarda o antigo como "anterior".
  // Devolve false se o hash atual já não era o apresentado.
  private async rotateRefreshToken(
    userId: string,
    prevHash: string,
    refreshToken: string,
  ) {
    try {
      const user = await this.userModel.findOneAndUpdate(
        { _id: userId, refreshTokenHash: prevHash },
        {
          $set: {
            refreshTokenHash: hashToken(refreshToken),
            previousRefreshTokenHash: prevHash,
          },
        },
      );
      return user !== null;
    } catch (error) {
      getErrorMongo(error, 'Erro ao salvar token de atualização.');
    }
  }

  // Grava só o hash do refresh token (null revoga a sessão), esquece o hash
  // anterior e apaga o campo refreshToken, em texto puro, que as versões
  // antigas gravavam. Vale para login, logout e revogação: uma sessão nova
  // não herda o "anterior" da sessão velha.
  private async saveRefreshToken(userId: string, refreshToken: string | null) {
    try {
      await this.userModel.updateOne(
        { _id: userId },
        {
          $set: {
            refreshTokenHash: refreshToken ? hashToken(refreshToken) : '',
            previousRefreshTokenHash: '',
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
