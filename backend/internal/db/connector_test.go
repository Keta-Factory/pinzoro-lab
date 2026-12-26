package db

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/aws/aws-sdk-go-v2/service/ssm/types"
)

type stubSSMClient struct {
	out *ssm.GetParameterOutput
	err error
}

func (s stubSSMClient) GetParameter(context.Context, *ssm.GetParameterInput, ...func(*ssm.Options)) (*ssm.GetParameterOutput, error) {
	return s.out, s.err
}

func TestConnectorSSMErrorRedactsSecret(t *testing.T) {
	c := NewConnector(stubSSMClient{err: errors.New("raw ssm detail")}, "/pinzoro-lab/dev/database-url")
	err := c.Ping(context.Background())
	if !errors.Is(err, ErrSSMRead) {
		t.Fatalf("expected ErrSSMRead, got %v", err)
	}
}

func TestConnectorInvalidURLRedactsSecret(t *testing.T) {
	badURL := "postgres://user:top-secret-password@%%%invalid"
	c := NewConnector(stubSSMClient{
		out: &ssm.GetParameterOutput{
			Parameter: &types.Parameter{
				Value: aws.String(badURL),
			},
		},
	}, "/pinzoro-lab/dev/database-url")

	err := c.Ping(context.Background())
	if !errors.Is(err, ErrDBConfig) {
		t.Fatalf("expected ErrDBConfig, got %v", err)
	}
	if strings.Contains(err.Error(), "top-secret-password") {
		t.Fatal("error leaked secret from database url")
	}
}
