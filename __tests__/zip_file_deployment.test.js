const core = require('@actions/core');
const validations = require('../validations');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const os = require('os');

jest.mock('@actions/core');

describe('ZIP File Deployment Tests', () => {
  let mockInputs;
  let tempDir;
  let testZipPath;

  beforeEach(() => {
    jest.resetAllMocks();

    // Create a temporary directory for test files within the project
    tempDir = path.join(process.cwd(), '__tests__', '.tmp-zip-test-' + Date.now());
    fs.mkdirSync(tempDir, { recursive: true });

    // Create a test ZIP file
    testZipPath = path.join(tempDir, 'test-function.zip');
    const zip = new AdmZip();
    zip.addFile('index.js', Buffer.from('exports.handler = async () => { return "test"; }', 'utf-8'));
    zip.writeZip(testZipPath);

    // Default mock for core.getInput
    mockInputs = {
      'function-name': 'test-function',
      'package-type': 'Zip',
      'code-artifacts-dir': '',
      'zip-file': '',
      'handler': 'index.handler',
      'runtime': 'nodejs20.x',
      'image-uri': ''
    };

    core.getInput = jest.fn((name) => mockInputs[name] || '');
    core.getBooleanInput = jest.fn(() => false);
    core.setFailed = jest.fn();
    core.warning = jest.fn();
    core.info = jest.fn();
  });

  afterEach(() => {
    // Clean up temporary directory
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('Validation', () => {
    test('should fail if both code-artifacts-dir and zip-file are provided', () => {
      mockInputs['code-artifacts-dir'] = 'dist';
      mockInputs['zip-file'] = 'function.zip';

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(false);
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('Cannot specify both code-artifacts-dir and zip-file')
      );
    });

    test('should fail if neither code-artifacts-dir nor zip-file are provided for Zip package type', () => {
      mockInputs['code-artifacts-dir'] = '';
      mockInputs['zip-file'] = '';

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(false);
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('Either code-artifacts-dir or zip-file must be provided')
      );
    });

    test('should accept zip-file when code-artifacts-dir is not provided', () => {
      mockInputs['zip-file'] = testZipPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.zipFile).toBe(testZipPath);
      expect(core.info).toHaveBeenCalledWith(expect.stringContaining('Using pre-built ZIP file'));
    });

    test('should accept code-artifacts-dir when zip-file is not provided', () => {
      mockInputs['code-artifacts-dir'] = 'dist';

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.codeArtifactsDir).toBe('dist');
    });

    test('should fail if zip-file path does not exist', () => {
      mockInputs['zip-file'] = path.join(tempDir, 'nonexistent.zip');

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(false);
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('zip-file path does not exist')
      );
    });

    test('should fail if zip-file path is a directory', () => {
      // Create a directory instead of a file
      const dirPath = path.join(tempDir, 'some-directory');
      fs.mkdirSync(dirPath);
      mockInputs['zip-file'] = dirPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(false);
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('zip-file path is not a file')
      );
    });

    test('should warn if zip-file does not have .zip extension', () => {
      // Create a file with .jar extension
      const jarPath = path.join(tempDir, 'function.jar');
      fs.writeFileSync(jarPath, 'test content');
      mockInputs['zip-file'] = jarPath;

      validations.validateAllInputs();

      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('zip-file should have .zip extension')
      );
    });

    test('should warn if zip-file is provided with Image package type', () => {
      mockInputs['package-type'] = 'Image';
      mockInputs['zip-file'] = 'function.zip';
      mockInputs['image-uri'] = 'my-ecr-repo:latest';

      validations.validateAllInputs();

      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('zip-file parameter is ignored when package-type is "Image"')
      );
    });

    test('should handle absolute paths for zip-file', () => {
      // testZipPath is already an absolute path
      mockInputs['zip-file'] = testZipPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.zipFile).toBe(testZipPath);
    });

    test('should handle relative paths for zip-file', () => {
      // Create a zip file with a relative path
      const relativeZipPath = path.join(tempDir, 'function.zip');
      const zip = new AdmZip();
      zip.addFile('index.js', Buffer.from('test', 'utf-8'));
      zip.writeZip(relativeZipPath);

      mockInputs['zip-file'] = relativeZipPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.zipFile).toBe(relativeZipPath);
    });

    test('should validate zip-file with path traversal attempt', () => {
      mockInputs['zip-file'] = '../../../etc/passwd';

      // This should be caught by validateAndResolvePath
      const result = validations.validateAllInputs();

      // The validation should fail due to path traversal
      expect(result.valid).toBe(false);
    });

    test('should accept .ZIP extension (case insensitive)', () => {
      // Create a zip file with uppercase extension
      const upperCaseZipPath = path.join(tempDir, 'function.ZIP');
      const zip = new AdmZip();
      zip.addFile('index.js', Buffer.from('test', 'utf-8'));
      zip.writeZip(upperCaseZipPath);

      mockInputs['zip-file'] = upperCaseZipPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(core.warning).not.toHaveBeenCalledWith(
        expect.stringContaining('zip-file should have .zip extension')
      );
    });
  });

  describe('Integration with existing functionality', () => {
    test('should return zipFile in validation results', () => {
      mockInputs['zip-file'] = testZipPath;

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.zipFile).toBe(testZipPath);
      expect(result.codeArtifactsDir).toBe('');
    });

    test('should not have zipFile when code-artifacts-dir is used', () => {
      mockInputs['code-artifacts-dir'] = 'dist';

      const result = validations.validateAllInputs();

      expect(result.valid).toBe(true);
      expect(result.zipFile).toBe('');
      expect(result.codeArtifactsDir).toBe('dist');
    });
  });
});
