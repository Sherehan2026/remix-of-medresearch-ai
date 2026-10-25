declare module "jstat" {
  const library: { jStat: { normal: { inv(p: number, mean: number, sd: number): number }; chisquare: { cdf(x: number, df: number): number } } };
  export default library;
}