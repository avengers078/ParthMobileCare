import * as fs from 'fs';
import * as path from 'path';

describe('Firebase Storage Security Rules Verification (BUG-01)', () => {
  const rulesPath = path.resolve(__dirname, '../storage.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  it('does not contain retired admin@parthmobile.com email', () => {
    expect(rules).not.toContain('admin@parthmobile.com');
  });

  it('requires email_verified == true in isAuthenticated()', () => {
    expect(rules).toMatch(/function\s+isAuthenticated\(\)\s*\{[\s\S]*?request\.auth\.token\.email_verified\s*==\s*true/);
  });

  it('authorizes admin via role custom claim or verified parthmobilecare07@gmail.com', () => {
    expect(rules).toContain("request.auth.token.role == 'admin'");
    expect(rules).toContain("request.auth.token.email == 'parthmobilecare07@gmail.com'");
  });

  it('restricts /kyc/ reads, updates, and deletes to isAdmin() and allows staff create-only', () => {
    const kycBlock = rules.match(/match \/kyc\/\{purchaseId\}\/\{fileName\}\s*\{[\s\S]*?\}/)?.[0] || '';
    expect(kycBlock).toContain('allow read: if isAdmin();');
    expect(kycBlock).toContain('allow create: if (isAdmin() || (resource == null && canCreateForRecord(purchaseId))) && isValidDocument();');
    expect(kycBlock).toContain('allow update: if isAdmin() && isValidDocument();');
    expect(kycBlock).toContain('allow delete: if isAdmin();');
    expect(kycBlock).not.toContain('allow read: if isAuthenticated();');
    expect(kycBlock).not.toContain('allow write: if isAuthenticated()');
  });

  it('restricts /signatures/ reads, updates, and deletes to isAdmin() and allows staff create-only', () => {
    const sigBlock = rules.match(/match \/signatures\/\{recordId\}\/\{fileName\}\s*\{[\s\S]*?\}/)?.[0] || '';
    expect(sigBlock).toContain('allow read: if isAdmin();');
    expect(sigBlock).toContain('allow create: if (isAdmin() || (resource == null && canCreateForRecord(recordId))) && isValidImage();');
    expect(sigBlock).toContain('allow update: if isAdmin() && isValidImage();');
    expect(sigBlock).toContain('allow delete: if isAdmin();');
    expect(sigBlock).not.toContain('allow read: if isAuthenticated();');
    expect(sigBlock).not.toContain('allow write: if isAuthenticated()');
  });

  it('keeps /salary_slips/ restricted to owner or admin and blocks unknown paths by default', () => {
    const slipBlock = rules.match(/match \/salary_slips\/\{staffId\}\/\{fileName\}\s*\{[\s\S]*?\}/)?.[0] || '';
    expect(slipBlock).toContain('allow read: if isAuthenticated() && (request.auth.uid == staffId || isManagerOrAdmin());');
    expect(rules).toContain('allow read, write: if false;');
  });
});
