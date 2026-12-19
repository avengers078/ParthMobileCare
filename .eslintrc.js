module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      files: ['jest.*Mock.js', 'jest.setup.js'],
      env: {
        jest: true,
      },
    },
  ],
};
