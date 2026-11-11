import bcrypt from 'bcryptjs';

export class PasswordHasher {
  // A real bcrypt hash used to keep login timing constant when the email does not exist.
  private readonly dummyHash: string;

  constructor(private readonly rounds: number) {
    this.dummyHash = bcrypt.hashSync('timing-safe-placeholder', rounds);
  }

  hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, this.rounds);
  }

  verify(plain: string, hash: string): Promise<boolean> {
    return bcrypt.compare(plain, hash);
  }

  /** Burns the same CPU time as a real comparison, so attackers can't detect valid emails by response time. */
  async verifyAgainstDummy(plain: string): Promise<false> {
    await bcrypt.compare(plain, this.dummyHash);
    return false;
  }
}
